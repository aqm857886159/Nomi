import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const catalog = {
    version: 12,
    vendors: [{
      key: "comfyui-local-candidate",
      name: "Local ComfyUI",
      enabled: false,
      baseUrlHint: "http://127.0.0.1:8188",
      authType: "none",
      meta: { adapterCandidateRevisionId: "revision-1", adapterCandidateSourceVendorKey: "comfyui-local" },
    }, {
      key: "comfyui-local",
      name: "ComfyUI source",
      enabled: true,
      baseUrlHint: "http://127.0.0.1:8188",
      authType: "none",
      meta: {},
    }],
    models: [{
      vendorKey: "comfyui-local-candidate",
      modelKey: "recovery-workflow",
      labelZh: "Recovery workflow",
      kind: "image",
      enabled: false,
      meta: { adapter: { state: "testing", runId: "revision-1" } },
      createdAt: "2026-08-28T00:00:00.000Z",
      updatedAt: "2026-08-28T00:00:00.000Z",
    }],
    mappings: [{
      id: "mapping-recovery",
      vendorKey: "comfyui-local-candidate",
      modelKey: "recovery-workflow",
      taskKind: "text_to_image",
      enabled: false,
      create: { method: "POST", path: "/prompt", request_transform: "comfyui-prompt",
        body: { prompt: { "1": { class_type: "SaveImage", inputs: { filename_prefix: "recovery" } } } } },
      query: { method: "GET", path: "/history/{{providerMeta.task_id}}", response_transform: "comfyui-history",
        response_mapping: { image_url: "image_url", error_message: "error" } },
      createdAt: "2026-08-28T00:00:00.000Z",
      updatedAt: "2026-08-28T00:00:00.000Z",
    }],
    apiKeysByVendor: {},
  };
  return { catalog, urls: [] as string[], hiddenPrompts: new Set<string>(), runningPrompts: new Set<string>(), queue: "empty" as "empty" | "running" | "offline" | "denied" | "invalid", active: false, viewFails: false, revealAfterQueue: false, decide: vi.fn(), history: "success" as "success" | "outputs-only" | "preview" | "wrong-id" | "error" | "offline" | "missing", normalPolls: 0 };
});

function historyResponse(promptId: string) {
  if (mocks.history === "missing" || mocks.hiddenPrompts.has(promptId)) return {};
  return {
    [mocks.history === "wrong-id" ? "another-prompt" : promptId]: mocks.history === "error"
      ? { status: { status_str: "error", completed: false, messages: [["execution_error", { exception_message: "CUDA out of memory" }]] }, outputs: {} }
      : {
        ...(mocks.history === "preview" ? { status: { status_str: "running", completed: false } }
          : mocks.history === "outputs-only" ? {} : { status: { status_str: "success", completed: true } }),
        outputs: { images: [{ filename: "recovered.png", subfolder: "", type: mocks.history === "preview" ? "temp" : "output" }] },
      },
  };
}

vi.mock("../catalog/catalogStore", () => ({
  readCatalog: vi.fn(() => mocks.catalog),
  mutateCatalog: vi.fn(),
  extractVendorExtraHeaders: vi.fn(() => undefined),
  normalizeProviderKind: vi.fn((value: unknown) => String(value || "openai-compatible")),
}));

vi.mock("../hardenedFetch", () => ({
  hardenedFetch: vi.fn(async (url: string) => {
    mocks.urls.push(url);
    if (url.includes("/history/")) {
      if (mocks.history === "offline") throw new TypeError("fetch failed");
      const promptId = url.split("/").at(-1)!;
      return {
        bytes: Buffer.from(JSON.stringify(historyResponse(promptId))),
        contentType: "application/json",
      };
    }
    if (url.endsWith("/queue")) {
      if (mocks.revealAfterQueue) mocks.history = "success";
      if (mocks.queue === "offline") throw new TypeError("queue unavailable");
      if (mocks.queue === "denied") throw new Error("HTTP 403");
      const queue = mocks.queue === "invalid" ? {} : {
        queue_pending: [],
        queue_running: mocks.queue === "running" ? [[1, "opaque-prompt-42"]] : Array.from(mocks.runningPrompts, (id) => [1, id]),
      };
      return { bytes: Buffer.from(JSON.stringify(queue)), contentType: "application/json" };
    }
    if (mocks.viewFails && url.includes("/view")) throw new TypeError("failed to fetch existing artifact");
    return { bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), contentType: "image/png" };
  }),
}));

vi.mock("../appFetch", async (load) => ({
  ...await load<typeof import("../appFetch")>(),
  appFetch: vi.fn(async (url: string) => {
    const target = new URL(url);
    if (target.pathname.startsWith("/history/")) {
      mocks.urls.push(target.href);
      if (mocks.normalPolls++ > 0) return new Response("{}", { status: 403 });
      return Response.json(historyResponse(target.pathname.split("/").at(-1)!));
    }
    return Response.json({ SaveImage: { python_module: "nodes", api_node: target.port === "18180" } });
  }),
}));

vi.mock("../logging/logFiles", async (load) => ({
  ...await load<typeof import("../logging/logFiles")>(),
  createLogFileSink: () => ({ append() {} }),
}));

vi.mock("../capabilityCore/rendererBridge", () => ({ requestRendererDecision: mocks.decide }));
vi.mock("../comfyuiProgressSocket", () => ({
  cancelComfyuiPrompt: vi.fn().mockResolvedValue({ ok: true, mode: "targeted" }),
}));
vi.mock("../catalog/comfyuiCandidateLifecycle", async (load) => ({
  ...await load<typeof import("../catalog/comfyuiCandidateLifecycle")>(),
  activeComfyCandidateRevision: () => mocks.active ? { vendorKey: "comfyui-local-candidate", modelKey: "recovery-workflow" } : undefined,
  failComfyCandidateRevision: vi.fn(),
  resolveComfyStagedCandidate: vi.fn(() => ({
    revisionId: "revision-1",
    vendor: mocks.catalog.vendors[0],
    model: mocks.catalog.models[0],
    mapping: mocks.catalog.mappings[0],
    apiKey: "",
    customConfig: {},
  })),
  promoteCertifiedComfyCandidate: vi.fn(),
}));

import { IntegrationSessionService } from "./integrationSession";
import { createRuntimeIntegrationSessionService, integrationSessionRuntimeDependencies } from "./integrationSessionRuntimeInstall";
import { handOffToNetwork } from "../outboundDispatchEvidence";
import { VendorRequestError } from "../shared/vendorFailure";
import { createProductionRunRepository } from "../productionRun/productionRunRepository";
import { ComfyUiConnector } from "./comfyuiConnector";
import { OperationLedger } from "./operationLedger";
import type { ComfyCertificationRuntime } from "./types";
import { certificationModeOperationKey } from "./modeIdentity";
import { promoteCertifiedComfyCandidate } from "../catalog/comfyuiCandidateLifecycle";

const WORKFLOW = JSON.stringify({
  "1": { class_type: "SaveImage", inputs: { filename_prefix: "recovery" } },
});

function sha(value: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** 一台真的会话服务 + 真的两本账；只有「ComfyUI 回了什么」由用例给。 */
async function comfyTrial(
  answers: { runTask: () => Promise<unknown>; fetchTaskResult?: ComfyCertificationRuntime["fetchTaskResult"]; baseUrl?: string },
  check: (trial: {
    submit: ReturnType<typeof vi.fn>;
    ledger: OperationLedger;
    begin: (workflowText?: string, baseUrl?: string, owner?: "codex" | "nomi") => { start: (key: string, confirmed?: boolean, recoverOnly?: boolean, recoveryToken?: string) => Promise<{ comfyRecoveryToken?: string; comfyRetryBilling?: "local" | "partner" | "unknown"; previousComfyBaseUrl?: string; previousResultCompleted?: true; stage: string; revision: number; blockingReason?: { code: string } }>; replay: (revision: number, key: string, confirmed?: boolean, recoveryOnly?: boolean, token?: string) => Promise<{ stage: string; revision: number; comfyRecoveryToken?: string; comfyRetryBilling?: "local" | "partner" | "unknown"; previousComfyBaseUrl?: string; previousResultCompleted?: true; blockingReason?: { code: string } }>; operation: (key: string) => ReturnType<OperationLedger["getByRunId"]>; stop: () => Promise<{ stage: string }> };
    runs: ReturnType<typeof createProductionRunRepository>;
  }) => Promise<void>,
): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-certification-run-"));
  const vendor = mocks.catalog.vendors[0];
  const source = mocks.catalog.vendors[1];
  const before = vendor.baseUrlHint;
  vi.stubEnv("NOMI_SETTINGS_DIR", root);
  try {
    vendor.baseUrlHint = answers.baseUrl ?? before;
    source.baseUrlHint = vendor.baseUrlHint || before;
    mocks.active = false;
    mocks.decide.mockReset().mockResolvedValue({ confirmed: true });
    const ledger = new OperationLedger(path.join(root, "operations.json"));
    const submit = vi.fn(answers.runTask);
    const service = createRuntimeIntegrationSessionService({
      filePath: path.join(root, "sessions.json"), comfyOperationLedger: ledger, runTask: submit as never,
      fetchTaskResult: (answers.fetchTaskResult ?? (async () => { throw new Error("unexpected poll"); })) as never,
      certification: {
        analyzeComfyWorkflow: async () => ({ ok: true, analysis: {} }),
        stageComfyWorkflow: () => ({ vendorKey: vendor.key, revisionId: "revision-1", modelKey: "recovery-workflow", taskKind: "text_to_image" }),
        prepareComfyWorkflow: ({ workflowText }: { workflowText: string }) => ({
          binding: { images: [] }, imported: { kind: "image", taskKind: "text_to_image" },
          mapping: { create: { body: { prompt: JSON.parse(workflowText) } } },
        }),
        reconcileComfyProduction: async (_prepared: unknown, promptId: string, io: {
          readHistory: (id: string) => Promise<{ status: string; outputs?: Array<{ url: string }> }>;
          readView: (url: string) => Promise<unknown>;
          promote: (evidence: unknown[]) => Promise<void> | void;
        }) => {
          const history = await io.readHistory(promptId);
          const output = history.outputs?.[0];
          if (history.status !== "succeeded" || !output) throw new Error("Fixture prompt did not succeed");
          await io.readView(output.url);
          await io.promote([]);
        },
      } as never,
    });
    await check({
      submit, ledger, runs: createProductionRunRepository({ projectDirResolver: () => path.join(root, "app-executions") }),
      begin: (workflowText = WORKFLOW, baseUrl = vendor.baseUrlHint, owner: "codex" | "nomi" = "codex") => {
        const session = service.begin({ kind: "comfyui-workflow", name: "Workflow", baseUrl }, owner);
        const workflow = service.submitWorkflow(session.id, session.revision, owner, workflowText, { outputNodeId: "1", outputKind: "image" });
        const ready = service.resolveInput(session.id, workflow.revision, owner, {});
        return {
          start: (key, confirmed, recoverOnly, recoveryToken) => service.start(session.id, ready.revision, owner, key, confirmed, recoverOnly, recoveryToken),
          replay: (revision, key, confirmed, recoveryOnly, token) => service.start(session.id, revision, owner, key, confirmed, recoveryOnly, token),
          operation: (key) => ledger.getByIdempotencyKey(`${session.id}:${key}`),
          stop: () => service.stopComfySelfCheck(session.id, owner),
        };
      },
    });
  } finally {
    source.baseUrlHint = vendor.baseUrlHint = before;
    mocks.active = false;
    mocks.viewFails = false;
    mocks.hiddenPrompts.clear();
    mocks.runningPrompts.clear();
    mocks.queue = "empty";
    mocks.revealAfterQueue = false;
    mocks.history = "success";
    mocks.normalPolls = 0;
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

/** 和真出口一样：先记进这一单的出网账，再发。 */
const onTheWire = <T>(answer: () => Promise<T>) => () =>
  handOffToNetwork("http://127.0.0.1:8188/prompt", { method: "POST", body: "{}" }, answer);

const accepted = () => ({ id: "opaque-prompt-42", kind: "text_to_image", status: "queued", assets: [], raw: {} });

describe("runtime ComfyUI reconciliation", () => {
  it("remembers a completed first poll before artifact download fails without recovery having run", () => comfyTrial({
    baseUrl: "http://127.0.0.1:18180",
    runTask: onTheWire(async () => accepted()),
    fetchTaskResult: integrationSessionRuntimeDependencies().fetchTaskResult,
  }, async ({ begin, submit }) => {
    mocks.urls.length = 0;
    mocks.viewFails = true;
    const original = begin();
    await original.start("original");
    expect(mocks.urls.filter((url) => url.includes("/history/"))).toHaveLength(1);
    expect(mocks.urls.filter((url) => url.includes("/view?"))).toHaveLength(1);
    expect(original.operation("original")).toMatchObject({ userAction: "save_completed_output", remoteTaskId: "opaque-prompt-42" });

    mocks.history = "missing";
    const open = begin();
    const shown = await open.start("retrieve");
    expect(shown).toMatchObject({ blockingReason: { code: "comfy_previous_result_unavailable" }, previousResultCompleted: true, comfyRecoveryToken: expect.any(String), comfyRetryBilling: "partner" });
    const held = await open.start("retrieve", false, true, shown.comfyRecoveryToken);
    expect(held).toMatchObject({ blockingReason: { code: "comfy_previous_result_unavailable" }, previousResultCompleted: true, comfyRecoveryToken: expect.any(String) });
    expect(submit).toHaveBeenCalledOnce();

    mocks.history = "success";
    mocks.viewFails = false;
    await expect(open.start("retrieve", false, true, held.comfyRecoveryToken)).resolves.toMatchObject({ stage: "completed" });
    expect(submit).toHaveBeenCalledOnce();
  }));

  it.each(["preview", "wrong-id"] as const)("does not lock an unverified first poll (%s)", (history) => comfyTrial({
    runTask: onTheWire(async () => accepted()),
    fetchTaskResult: integrationSessionRuntimeDependencies().fetchTaskResult,
  }, async ({ begin, submit }) => {
    mocks.urls.length = 0;
    mocks.history = history;
    const original = begin();
    await original.start("original");
    expect(mocks.urls.some((url) => url.includes("/history/opaque-prompt-42"))).toBe(true);
    expect(mocks.urls.some((url) => url.includes("/view?"))).toBe(false);
    expect(original.operation("original")).not.toMatchObject({ userAction: "save_completed_output" });
    await expect(begin().start("recover")).resolves.toMatchObject({ blockingReason: { code: "comfy_certification_recovery_required" } });
    expect(submit).toHaveBeenCalledOnce();
  }));
  it("recovers B's known result before an older unknown A without issuing C", async () => {
    let attempts = 0;
    await comfyTrial({
      runTask: onTheWire(async () => {
        if (++attempts === 1) return { ...accepted(), id: "prompt-a" };
        return accepted();
      }),
      fetchTaskResult: async () => { throw new TypeError("the poll was interrupted"); },
    }, async ({ begin, submit }) => {
      mocks.history = "missing";
      const first = begin();
      await first.start("a");
      const second = begin();
      const offer = await second.start("b");
      expect(offer).toMatchObject({ blockingReason: { code: "comfy_previous_not_found_local" } });
      mocks.decide.mockResolvedValue({ confirmed: true });
      await second.start("b", true, false, offer.comfyRecoveryToken);
      expect(first.operation("a")).toMatchObject({ checkpoint: "submission_unknown" });
      expect(second.operation("b")).toMatchObject({ remoteTaskId: "opaque-prompt-42" });

      mocks.history = "success";
      mocks.urls.length = 0;
      await expect(begin().start("c")).resolves.toMatchObject({ stage: "completed" });
      expect(mocks.urls).toContain("http://127.0.0.1:8188/history/opaque-prompt-42");
      expect(submit).toHaveBeenCalledTimes(2);
      expect(first.operation("a")).toMatchObject({
        checkpoint: "superseded",
        submissionState: "settled",
        remoteTaskId: "prompt-a",
        settledResult: { ok: false, errorCategory: "unknown", reasonCode: "outcome_unknown_rerun_confirmed" },
      });
    });
  });

  it("does not certify a changed workflow with a prior prompt for the same model", () => comfyTrial({
    runTask: onTheWire(async () => accepted()),
    fetchTaskResult: async () => { throw new TypeError("poll interrupted"); },
  }, async ({ begin, submit }) => {
    const mapping = mocks.catalog.mappings[0];
    const graph = mapping.create.body.prompt;
    const promote = vi.mocked(promoteCertifiedComfyCandidate);
    promote.mockClear();
    try {
      const first = begin();
      await first.start("workflow-a");
      mapping.create.body.prompt = { "1": { class_type: "SaveImage", inputs: { filename_prefix: "other-workflow" } } };
      mocks.history = "success";
      await expect(begin().start("workflow-b")).resolves.toMatchObject({
        blockingReason: { code: "comfy_previous_import_failed" },
      });
      expect(promote).not.toHaveBeenCalled();
      expect(submit).toHaveBeenCalledOnce();
    } finally {
      mapping.create.body.prompt = graph;
    }
  }));

  it("looks up the original prompt address after the source connection is edited and lets a confirmed retry proceed", async () => {
    let sends = 0;
    await comfyTrial({
      runTask: onTheWire(async () => {
        if (++sends === 1) return accepted();
        mocks.active = true;
        return { ...accepted(), id: "new-port-prompt", status: "succeeded", assets: [{ type: "image", url: "fixture" }] };
      }),
      fetchTaskResult: async () => { throw new TypeError("poll interrupted"); },
    }, async ({ begin, submit }) => {
      const source = mocks.catalog.vendors[1];
      const candidate = mocks.catalog.vendors[0];
      const original = source.baseUrlHint;
      try {
        await begin(WORKFLOW, source.baseUrlHint).start("old-address");
        source.baseUrlHint = "http://127.0.0.1:8000";
        candidate.baseUrlHint = "http://127.0.0.1:8000";
        mocks.history = "offline";
        mocks.urls.length = 0;
        const next = begin(WORKFLOW, source.baseUrlHint);
        const oldResult = await next.start("edited-address");
        expect(oldResult).toMatchObject({
          blockingReason: { code: "comfy_previous_connection_changed" },
          previousComfyBaseUrl: original,
          comfyRecoveryToken: expect.any(String),
          comfyRetryBilling: "local",
        });
        expect(mocks.urls).toContain("http://127.0.0.1:8188/history/opaque-prompt-42");
        expect(mocks.urls).not.toContain("http://127.0.0.1:8000/history/opaque-prompt-42");
        expect(submit).toHaveBeenCalledOnce();

        await expect(next.start("edited-address", true, false, oldResult.comfyRecoveryToken)).resolves.toMatchObject({ stage: "completed" });
        expect(submit).toHaveBeenCalledTimes(2);
        expect(mocks.decide).not.toHaveBeenCalled();
      } finally {
        source.baseUrlHint = original;
        candidate.baseUrlHint = original;
      }
    });
  });

  it("keeps the receipt recoverable when ComfyUI acknowledges an interrupt and later completes", async () => {
    let afterAcceptance!: () => void;
    const querying = new Promise<void>((resolve) => { afterAcceptance = resolve; });
    await comfyTrial({
      runTask: onTheWire(async () => accepted()),
      fetchTaskResult: () => { afterAcceptance(); return new Promise(() => {}); },
    }, async ({ begin, submit }) => {
      const first = begin();
      const pending = first.start("stop-receipt");
      await querying;
      await expect(first.stop()).resolves.toMatchObject({ stage: "cancelled" });
      await pending;
      expect(first.operation("stop-receipt")).toMatchObject({ remoteTaskId: "opaque-prompt-42" });
      expect(first.operation("stop-receipt")?.checkpoint).not.toBe("cancelled");

      mocks.history = "success";
      await expect(begin().start("retrieve")).resolves.toMatchObject({ stage: "completed" });
      expect(submit).toHaveBeenCalledOnce();
    });
  });

  it("recovers an App acceptance when the ComfyUI ledger write was interrupted", () => comfyTrial({
    runTask: onTheWire(async () => accepted()),
  }, async ({ begin, ledger, submit, runs }) => {
    vi.spyOn(ledger, "markSubmitted").mockImplementationOnce(() => { throw new Error("synthetic crash before ComfyUI receipt write"); });
    const first = begin();
    await expect(first.start("receipt-gap")).resolves.toMatchObject({ stage: "ready_to_certify", blockingReason: { code: "comfy_certification_recovery_required" } });
    const operation = first.operation("receipt-gap")!;
    expect(operation.remoteTaskId).toBeUndefined();
    expect(runs.read("app-executions", operation.runId)?.jobs[0]?.providerTaskId).toBe("opaque-prompt-42");

    mocks.history = "success";
    mocks.urls.length = 0;
    await expect(begin().start("recover-gap")).resolves.toMatchObject({ stage: "completed" });
    expect(mocks.urls).toContain("http://127.0.0.1:8188/history/opaque-prompt-42");
    expect(submit).toHaveBeenCalledOnce();
  }));

  it.each([
    ["http://127.0.0.1:8188", 0], ["http://192.168.1.25:8188", 0], ["https://cloud.invalid", 0], ["", 0],
  ] as const)("ComfyUI certification at %s asks for %i approvals and submits once across replay", (baseUrl, approvals) => comfyTrial({
    baseUrl,
    runTask: async () => {
      mocks.active = true;
      return { id: "prompt-42", status: "succeeded", assets: [{ type: "image", url: "fixture" }] };
    },
  }, async ({ begin, runs, submit }) => {
    const trial = begin();
    const key = "one-attempt";
    const result = await trial.start(key);
    const id = trial.operation(key)!.runId;
    expect(mocks.decide).toHaveBeenCalledTimes(approvals);
    expect(result.stage).toBe("completed");
    expect(runs.read("app-executions", id)?.status).toBe("completed");
    expect(runs.readApprovals("app-executions", id)).toMatchObject([{ maxAttemptsPerJob: 1 }]);
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ vendor: mocks.catalog.vendors[0].key }),
      expect.objectContaining({ spendGate: expect.any(Function) }), { idempotencyKey: `${id}:attempt-1:1` });
    await expect(trial.replay(result.revision, key)).resolves.toMatchObject({ stage: "completed" });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(mocks.decide).toHaveBeenCalledTimes(approvals);
  }));

  it("requires a cost confirmation for a Partner node even on a loopback connection", () => comfyTrial({
    baseUrl: "http://127.0.0.1:18180",
    runTask: async () => { throw new Error("the declined request must not reach the transport"); },
  }, async ({ begin, submit }) => {
    mocks.decide.mockResolvedValue({ confirmed: false });
    await expect(begin().start("partner")).resolves.toMatchObject({ stage: "failed" });
    expect(mocks.decide).toHaveBeenCalledExactlyOnceWith("spend.confirm", expect.objectContaining({
      quote: expect.objectContaining({ lines: [expect.objectContaining({ price: null })] }),
    }));
    expect(submit).not.toHaveBeenCalled();
  }));

  // 对方亲口说没做成 = 这一单有了结局，创作者换一张工作流再试不该被它挡住；不知道成没成的才挡。
  const refused = () => new VendorRequestError("（HTTP 400）Prompt outputs failed validation", { vendorKey: "comfyui-local-candidate", method: "POST", url: "", httpStatus: 400,
    upstreamMsg: "Prompt outputs failed validation", category: "input", retryable: false }, { httpStatus: 400, envelopeFailure: true, taskIdReturned: false });
  const queued = async () => ({ id: "prompt-42", kind: "text_to_image", status: "queued", assets: [], raw: {} });
  it.each([
    ["排队之后报失败", onTheWire(queued), async () => ({ result: { id: "prompt-42", status: "failed", assets: [], raw: {}, error: "CUDA out of memory" } }), true],
    ["当场拒收", onTheWire(async () => { throw refused(); }), undefined, true],
    ["发出去之后断线", onTheWire(async () => { throw new TypeError("fetch failed"); }), undefined, false],
    ["排队之后查不到结果", onTheWire(queued), async () => { throw new TypeError("fetch failed"); }, false],
    ["说做成了却没给东西", onTheWire(async () => ({ id: "prompt-42", kind: "text_to_image", status: "succeeded", assets: [], raw: {} })), undefined, false],
  ] as const)("试跑%s：有结局才结案，新的一次接入放不放行跟着它走", (_name, runTask, fetchTaskResult, ended) => comfyTrial({ runTask, fetchTaskResult }, async ({ begin, submit }) => {
    const first = begin();
    mocks.history = "missing";
    await expect(first.start("first")).resolves.toMatchObject({ stage: ended ? "failed" : "ready_to_certify" });
    expect(first.operation("first")).toMatchObject(ended
      ? { checkpoint: "cancelled", submissionState: "settled", settledResult: { ok: false } }
      : { checkpoint: "submission_unknown", submissionState: "unknown" });

    const next = begin();
    const second = await next.start("second");
    if (ended) {
      expect(submit).toHaveBeenCalledTimes(2);
      return;
    }
    expect(second).toMatchObject({
      stage: "ready_to_certify",
      blockingReason: { code: first.operation("first")?.remoteTaskId ? "comfy_previous_not_found_local" : "comfy_previous_unknown" },
      comfyRecoveryToken: expect.any(String),
      comfyRetryBilling: "local",
    });
    expect(submit).toHaveBeenCalledTimes(1);
    await next.start("second", true, false, second.comfyRecoveryToken);
    expect(submit).toHaveBeenCalledTimes(2);
    expect(mocks.decide).not.toHaveBeenCalled();
  }));

  it("requires a new approval before sending after an unresolved previous attempt", () => comfyTrial({
    baseUrl: "http://127.0.0.1:18180",
    runTask: onTheWire(async () => ({ id: "opaque-prompt-42", kind: "text_to_image", status: "queued", assets: [], raw: {} })),
    fetchTaskResult: async () => { throw new TypeError("the first connection was interrupted"); },
  }, async ({ begin, submit }) => {
    mocks.history = "missing";
    const first = begin();
    await expect(first.start("first")).resolves.toMatchObject({ stage: "ready_to_certify", blockingReason: { code: "comfy_certification_recovery_required" } });
    const next = begin();
    await expect(next.start("retry", true)).resolves.toMatchObject({ stage: "ready_to_certify" });
    expect(submit).toHaveBeenCalledOnce();
    const offer = await next.start("retry");
    expect(offer).toMatchObject({ stage: "ready_to_certify", blockingReason: { code: "comfy_previous_partner" } });
    expect(submit).toHaveBeenCalledOnce();
    mocks.decide.mockResolvedValue({ confirmed: false });
    await expect(next.start("retry", true, false, offer.comfyRecoveryToken)).resolves.toMatchObject({ stage: "failed" });
    expect(mocks.decide).toHaveBeenCalledTimes(2);
    expect(submit).toHaveBeenCalledOnce();
  }));

  it.each([
    { baseUrl: "http://127.0.0.1:8188", code: "comfy_previous_not_found_local", startsPriced: false },
    { baseUrl: "http://127.0.0.1:18180", code: "comfy_previous_partner", startsPriced: true },
  ])("offers a confirmed retry in the same check only after an exact clean miss ($code)", ({ baseUrl, code, startsPriced }) => {
    let sends = 0;
    return comfyTrial({
      baseUrl,
      runTask: onTheWire(async () => {
        if (++sends === 1) return accepted();
        mocks.active = true;
        return { ...accepted(), id: "retry-prompt", status: "succeeded", assets: [{ type: "image", url: "fixture" }] };
      }),
      fetchTaskResult: async () => { throw new TypeError("poll interrupted"); },
    }, async ({ begin, submit, ledger }) => {
      const first = begin();
      const pending = await first.start("first");
      mocks.history = "missing";
      mocks.urls.length = 0;
      const offer = await first.replay(pending.revision, "first", false, true);
      expect(offer).toMatchObject({
        blockingReason: { code }, comfyRecoveryToken: expect.any(String),
      });
      expect(mocks.urls.filter((url) => url.includes("/history/"))).toHaveLength(2);
      expect(submit).toHaveBeenCalledOnce();
      await first.replay(offer.revision, "first", true, false, "wrong-token");
      expect(submit).toHaveBeenCalledOnce();
      const refreshed = await first.replay(offer.revision, "first", false, true);
      await expect(first.replay(refreshed.revision, "first", true, false, refreshed.comfyRecoveryToken)).resolves.toMatchObject({ stage: "completed" });
      expect(submit).toHaveBeenCalledTimes(2);
      expect(mocks.decide).toHaveBeenCalledTimes(startsPriced ? 2 : 0);
      if (startsPriced) expect(mocks.decide).toHaveBeenLastCalledWith("spend.confirm", expect.objectContaining({
        intent: "model-trial-uncertain-prior", quote: expect.objectContaining({ lines: [expect.objectContaining({ price: null })] }),
      }));
      expect(first.operation("first")).toMatchObject({
        remoteTaskId: "opaque-prompt-42",
        checkpoint: "superseded",
        submissionState: "settled",
        settledResult: { ok: false, errorCategory: "unknown", reasonCode: "outcome_unknown_rerun_confirmed" },
      });
      expect(ledger.snapshot().operations.some((operation) => operation.remoteTaskId === "retry-prompt")).toBe(true);
      mocks.active = false;
      await expect(begin().start("third")).resolves.toMatchObject({ stage: "completed" });
      expect(submit).toHaveBeenCalledTimes(3);
    });
  });

  it("still asks for spend approval when the final retry quote is unverified", () => comfyTrial({
    runTask: onTheWire(async () => accepted()),
    fetchTaskResult: async () => { throw new TypeError("poll interrupted"); },
  }, async ({ begin, submit }) => {
    const trial = begin();
    const pending = await trial.start("original");
    mocks.history = "missing";
    const offer = await trial.replay(pending.revision, "original", false, true);
    expect(offer).toMatchObject({ blockingReason: { code: "comfy_previous_not_found_local" }, comfyRecoveryToken: expect.any(String) });
    const body = mocks.catalog.mappings[0].create.body;
    const original = body.prompt;
    body.prompt = { "1": { class_type: "UnverifiedCustomNode", inputs: { filename_prefix: "recovery" } } };
    try {
      mocks.decide.mockResolvedValue({ confirmed: false });
      await expect(trial.replay(offer.revision, "original", true, false, offer.comfyRecoveryToken)).resolves.toMatchObject({ stage: "failed" });
      expect(mocks.decide).toHaveBeenCalledExactlyOnceWith("spend.confirm", expect.objectContaining({ intent: "model-trial-uncertain-prior" }));
      expect(submit).toHaveBeenCalledOnce();
    } finally {
      body.prompt = original;
    }
  }));

  it("rechecks the exact receipt at confirmation and refuses a formerly offered retry during an outage", () => comfyTrial({
    runTask: onTheWire(async () => accepted()),
    fetchTaskResult: async () => { throw new TypeError("poll interrupted"); },
  }, async ({ begin, submit }) => {
    const trial = begin();
    const pending = await trial.start("original");
    mocks.history = "missing";
    const offer = await trial.replay(pending.revision, "original", false, true);
    expect(offer.comfyRecoveryToken).toBeTruthy();
    mocks.queue = "offline";
    await expect(trial.replay(offer.revision, "original", true, false, offer.comfyRecoveryToken)).resolves.toMatchObject({
      blockingReason: { code: "comfy_certification_recovery_required" },
    });
    expect(submit).toHaveBeenCalledOnce();
    expect(mocks.decide).not.toHaveBeenCalled();
  }));

  it.each(["running", "offline", "denied", "invalid"] as const)(
    "blocks retry only when queue proves the prior prompt is running, and allows confirmed retry when queue is %s",
    (queue) => comfyTrial({
      runTask: onTheWire(async () => accepted()),
      fetchTaskResult: async () => { throw new TypeError("poll interrupted"); },
    }, async ({ begin, submit }) => {
      mocks.history = "missing";
      mocks.queue = queue;
      await begin().start("original");
      const next = begin();
      const result = await next.start("new");
      expect(result.blockingReason?.code).toBe(queue === "running" ? "comfy_previous_running" : "comfy_certification_recovery_required");
      expect(submit).toHaveBeenCalledOnce();
      await next.start("new", true, false, result.comfyRecoveryToken);
      expect(submit).toHaveBeenCalledTimes(queue === "running" ? 1 : 2);
    }),
  );

  it("recovers a completion between the two history checks without offering a retry", () => comfyTrial({
    runTask: onTheWire(async () => accepted()),
    fetchTaskResult: async () => { throw new TypeError("poll interrupted"); },
  }, async ({ begin, submit }) => {
    const trial = begin();
    const pending = await trial.start("original");
    mocks.history = "missing";
    mocks.revealAfterQueue = true;
    await expect(trial.replay(pending.revision, "original", false, true)).resolves.toMatchObject({ stage: "completed" });
    expect(submit).toHaveBeenCalledOnce();
  }));

  it("returns the original address during recovery of the same check after a connection edit", () => comfyTrial({
    runTask: onTheWire(async () => accepted()),
    fetchTaskResult: async () => { throw new TypeError("poll interrupted"); },
  }, async ({ begin, submit }) => {
    const trial = begin();
    const pending = await trial.start("original");
    const source = mocks.catalog.vendors[1];
    const original = source.baseUrlHint;
    source.baseUrlHint = "http://127.0.0.1:8189";
    try {
      await expect(trial.replay(pending.revision, "original", false, true)).resolves.toMatchObject({
        blockingReason: { code: "comfy_previous_connection_changed" },
        previousComfyBaseUrl: original,
      });
      expect(submit).toHaveBeenCalledOnce();
    } finally {
      source.baseUrlHint = original;
    }
  }));

  it("reports a changed address without inferring completion after an original-address miss", () => comfyTrial({
    runTask: onTheWire(async () => accepted()),
    fetchTaskResult: async () => { throw new TypeError("poll interrupted"); },
  }, async ({ begin, submit }) => {
    const trial = begin();
    const pending = await trial.start("original");
    const source = mocks.catalog.vendors[1];
    const original = source.baseUrlHint;
    source.baseUrlHint = "http://127.0.0.1:8189";
    mocks.history = "missing";
    try {
      const result = await trial.replay(pending.revision, "original", false, true);
      expect(result).toMatchObject({ blockingReason: { code: "comfy_previous_connection_changed" }, previousComfyBaseUrl: original });
      expect(result).not.toMatchObject({ previousResultCompleted: true });
      expect(submit).toHaveBeenCalledOnce();
    } finally {
      source.baseUrlHint = original;
    }
  }));

  it.each(["first poll", "recovery"] as const)(
    "keeps an output-only receipt uncertain and read-only after history is lost (%s)", (observedDuring) => comfyTrial({
      baseUrl: "http://127.0.0.1:18180",
      runTask: onTheWire(async () => accepted()),
      fetchTaskResult: observedDuring === "first poll"
        ? integrationSessionRuntimeDependencies().fetchTaskResult
        : async () => { throw new TypeError("poll interrupted"); },
    }, async ({ begin, submit }) => {
      mocks.urls.length = 0;
      mocks.history = "outputs-only";
      mocks.viewFails = true;
      const original = begin();
      await original.start("original");
      if (observedDuring === "recovery") await begin().start("retrieve");
      expect(mocks.urls.filter((url) => url.includes("/view?"))).toHaveLength(1);

      mocks.history = "missing";
      const open = begin();
      const missing = await open.start("retrieve");
      const uncertain = { blockingReason: { code: "comfy_certification_recovery_required" }, comfyRecoveryToken: expect.any(String), comfyRetryBilling: "partner" };
      expect(missing).toMatchObject(uncertain);
      expect(missing).not.toMatchObject({ previousResultCompleted: true });
      const held = await open.start("retrieve", false, true, missing.comfyRecoveryToken);
      expect(held).toMatchObject(uncertain);
      expect(held).not.toMatchObject({ previousResultCompleted: true });
      expect(mocks.decide).toHaveBeenCalledOnce();
      expect(submit).toHaveBeenCalledOnce();

      mocks.history = "outputs-only";
      mocks.viewFails = false;
      await expect(open.start("retrieve", false, true, held.comfyRecoveryToken)).resolves.toMatchObject({ stage: "completed" });
      expect(submit).toHaveBeenCalledOnce();
    }),
  );

  it("invalidates a previously offered retry when the original task is later known to be complete", () => comfyTrial({
    runTask: onTheWire(async () => accepted()),
    fetchTaskResult: async () => { throw new TypeError("poll interrupted"); },
  }, async ({ begin, submit }) => {
    await begin().start("original");
    mocks.history = "missing";
    const retry = begin();
    const offer = await retry.start("retry");
    expect(offer).toMatchObject({ blockingReason: { code: "comfy_previous_not_found_local" }, comfyRecoveryToken: expect.any(String) });

    mocks.history = "success";
    mocks.viewFails = true;
    await expect(begin().start("recover")).resolves.toMatchObject({ blockingReason: { code: "comfy_previous_import_failed" } });
    mocks.history = "missing";
    await expect(retry.start("retry", true, false, offer.comfyRecoveryToken)).resolves.toMatchObject({
      blockingReason: { code: "comfy_previous_result_unavailable" }, previousResultCompleted: true,
    });
    expect(submit).toHaveBeenCalledOnce();
    expect(mocks.decide).not.toHaveBeenCalled();
  }));

  it("blocks retry while a sibling is running, and offers save-again plus confirmed retry once missing", () => {
    let sent = 0;
    return comfyTrial({
      runTask: onTheWire(async () => {
        if (++sent <= 2) return { ...accepted(), id: sent === 1 ? "prior-a" : "prior-b" };
        mocks.active = true;
        return { ...accepted(), id: "retry-c", status: "succeeded", assets: [{ type: "image", url: "fixture" }] };
      }),
      fetchTaskResult: async () => { throw new TypeError("poll interrupted"); },
    }, async ({ begin, submit }) => {
      mocks.history = "missing";
      const a = begin();
      await a.start("a");
      const b = begin();
      const offer = await b.start("b");
      await b.start("b", true, false, offer.comfyRecoveryToken);
      expect(submit).toHaveBeenCalledTimes(2);

      mocks.history = "success";
      mocks.viewFails = true;
      mocks.hiddenPrompts.add("prior-b");
      const current = begin();
      const shown = await current.start("save");
      expect(shown.blockingReason?.code).toBe("comfy_previous_import_failed");
      mocks.history = "missing";
      mocks.runningPrompts.add("prior-b");
      const blocked = await current.start("save", false, true, shown.comfyRecoveryToken);
      expect(blocked).toMatchObject({ blockingReason: { code: "comfy_previous_running" } });
      await current.start("save", true, false, blocked.comfyRecoveryToken);
      expect(submit).toHaveBeenCalledTimes(2);

      mocks.runningPrompts.clear();
      const available = await current.start("save");
      expect(available).toMatchObject({
        blockingReason: { code: "comfy_previous_result_unavailable" },
        previousResultCompleted: true,
        comfyRecoveryToken: expect.any(String),
        comfyRetryBilling: "local",
      });
      await expect(current.start("save", true, false, available.comfyRecoveryToken)).resolves.toMatchObject({ stage: "completed" });
      expect(submit).toHaveBeenCalledTimes(3);
      expect(mocks.decide).not.toHaveBeenCalled();
      expect(a.operation("a")).toMatchObject({
        checkpoint: "submitted",
        submissionState: "submitted",
        remoteTaskId: "prior-a",
        userAction: "save_completed_output",
      });
      expect(a.operation("a")?.settledResult).toBeUndefined();
      expect(b.operation("b")).toMatchObject({
        checkpoint: "superseded",
        submissionState: "settled",
        remoteTaskId: "prior-b",
        settledResult: { ok: false, errorCategory: "unknown", reasonCode: "outcome_unknown_rerun_confirmed" },
      });
    });
  });

  it.each(["unfinished", "failed", "disconnected"] as const)(
    "keeps the prior unresolved operation intact when a confirmed retry is %s",
    async (retryOutcome) => {
      let sends = 0;
      let retryAccepted!: () => void;
      const retryInFlight = new Promise<void>((resolve) => { retryAccepted = resolve; });
      await comfyTrial({
        runTask: onTheWire(async () => {
          sends += 1;
          if (sends === 1) return { ...accepted(), id: "prior-a" };
          if (retryOutcome === "failed") throw refused();
          return { ...accepted(), id: "retry-b" };
        }),
        fetchTaskResult: async () => {
          if (sends === 2 && retryOutcome === "unfinished") {
            retryAccepted();
            return new Promise(() => {});
          }
          throw new TypeError("poll interrupted");
        },
      }, async ({ begin, submit }) => {
        mocks.history = "missing";
        const first = begin();
        await first.start("a");
        expect(first.operation("a")).toMatchObject({ checkpoint: "submission_unknown", remoteTaskId: "prior-a" });

        const second = begin();
        const offer = await second.start("b");
        expect(offer.comfyRecoveryToken).toBeTruthy();
        if (retryOutcome === "unfinished") {
          const running = second.start("b", true, false, offer.comfyRecoveryToken);
          await retryInFlight;
          expect(first.operation("a")).toMatchObject({ checkpoint: "submission_unknown", submissionState: "unknown", remoteTaskId: "prior-a" });
          await second.stop();
          await running;
        } else {
          const result = await second.start("b", true, false, offer.comfyRecoveryToken);
          expect(result.stage).toBe(retryOutcome === "failed" ? "failed" : "ready_to_certify");
        }
        expect(submit).toHaveBeenCalledTimes(2);
        expect(first.operation("a")).toMatchObject({
          checkpoint: "submission_unknown",
          submissionState: "unknown",
          remoteTaskId: "prior-a",
        });
        expect(first.operation("a")?.settledResult).toBeUndefined();
      });
    },
  );

  it("keeps a prior unknown operation retrievable if it is observed completed while a confirmed retry runs", async () => {
    let sends = 0;
    let retrySubmitted!: () => void;
    const retryInFlight = new Promise<void>((resolve) => { retrySubmitted = resolve; });
    let releaseRetry!: () => void;
    const retryGate = new Promise<void>((resolve) => { releaseRetry = resolve; });
    await comfyTrial({
      runTask: onTheWire(async () => {
        sends += 1;
        if (sends === 1) return { ...accepted(), id: "prior-a" };
        retrySubmitted();
        await retryGate;
        mocks.active = true;
        return { ...accepted(), id: "retry-b", status: "succeeded", assets: [{ type: "image", url: "fixture" }] };
      }),
      fetchTaskResult: async () => { throw new TypeError("poll interrupted"); },
    }, async ({ begin, submit }) => {
      mocks.history = "missing";
      const first = begin();
      await first.start("a");
      expect(first.operation("a")).toMatchObject({ checkpoint: "submission_unknown", submissionState: "unknown", remoteTaskId: "prior-a" });

      const second = begin();
      const offer = await second.start("b");
      expect(offer).toMatchObject({ blockingReason: { code: "comfy_previous_not_found_local" }, comfyRecoveryToken: expect.any(String) });

      const retryRun = second.start("b", true, false, offer.comfyRecoveryToken);
      await retryInFlight;

      // While the confirmed retry is running, the prior prompt finishes upstream and is observed (save fails transiently).
      mocks.history = "success";
      mocks.viewFails = true;
      mocks.hiddenPrompts.add("retry-b");
      const observed = await begin().start("a");
      expect(observed.blockingReason?.code).toBe("comfy_previous_running");
      expect(first.operation("a")).toMatchObject({
        checkpoint: "submitted",
        submissionState: "submitted",
        remoteTaskId: "prior-a",
        userAction: "save_completed_output",
      });

      releaseRetry();
      await expect(retryRun).resolves.toMatchObject({ stage: "completed" });
      expect(submit).toHaveBeenCalledTimes(2);

      // The completed prior receipt must remain intact for save-again instead of being marked failed/superseded.
      expect(first.operation("a")).toMatchObject({
        checkpoint: "submitted",
        submissionState: "submitted",
        remoteTaskId: "prior-a",
        userAction: "save_completed_output",
      });
      expect(first.operation("a")?.settledResult).toBeUndefined();

      mocks.viewFails = false;
      await expect(begin().start("a")).resolves.toMatchObject({ stage: "completed" });
      expect(submit).toHaveBeenCalledTimes(2);
      expect(first.operation("a")).toMatchObject({
        checkpoint: "finalized",
        submissionState: "settled",
        remoteTaskId: "prior-a",
        settledResult: { ok: true },
      });
    });
  });

  it.each(["no-prompt-id", "missing-session", "other-owner"] as const)(
    "lets confirmed retry proceed when a sibling receipt is %s instead of deadlocking in comfy_retry_group_pending",
    async (siblingCase) => {
      let sends = 0;
      await comfyTrial({
        runTask: onTheWire(async () => {
          sends += 1;
          if (siblingCase === "no-prompt-id" && sends === 1) throw new TypeError("fetch failed");
          if (sends <= (siblingCase === "missing-session" ? 1 : 2)) return { ...accepted(), id: `prior-${sends}` };
          mocks.active = true;
          return { ...accepted(), id: "final-prompt", status: "succeeded", assets: [{ type: "image", url: "fixture" }] };
        }),
        fetchTaskResult: async () => { throw new TypeError("poll interrupted"); },
      }, async ({ begin, ledger, submit }) => {
        mocks.history = "missing";
        if (siblingCase === "missing-session") {
          const orphanRunId = "integration-deleted-session-0123456789abcdef01234567";
          const contractDigest = sha({ orphan: true });
          const begun = ledger.begin({
            runId: orphanRunId, contractDigest, idempotencyKey: "deleted:orphan", lineageRootVendorKey: "comfyui-local",
            sourceVendorKey: "comfyui-local", selectedModels: [], leaseOwner: "test", leaseToken: "lease-orphan",
            attempt: 1, childRunRef: { runId: orphanRunId, revisionDigest: contractDigest }, providerIdempotency: "unknown",
            now: "2026-08-28T00:00:00.000Z",
          });
          const opKey = certificationModeOperationKey("recovery-workflow", "text_to_image", 1);
          const sub = ledger.markSubmitting(orphanRunId, {
            operationKey: opKey, modelKey: "recovery-workflow", taskKind: "text_to_image", attempt: 1,
            providerIdempotency: "unknown", expectedRevision: begun.operation!.revision, now: "2026-08-28T00:00:01.000Z",
          });
          ledger.markSubmitted(orphanRunId, {
            operationKey: opKey, remoteTaskId: "orphan-prompt", expectedRevision: sub.revision, now: "2026-08-28T00:00:02.000Z",
          });
        } else {
          const peerOwner = siblingCase === "other-owner" ? "nomi" : "codex";
          await begin(WORKFLOW, undefined, peerOwner).start("peer");
        }
        const displayed = begin();
        const firstOffer = await displayed.start("displayed");
        expect(firstOffer.comfyRecoveryToken).toBeTruthy();
        await displayed.start("displayed", true, false, firstOffer.comfyRecoveryToken);
        const sendsBeforeRetry = submit.mock.calls.length;

        mocks.history = "success";
        mocks.viewFails = true;
        const current = begin();
        const shown = await current.start("check");
        expect(shown.comfyRecoveryToken).toBeTruthy();
        mocks.history = "missing";
        const recovered = await current.start("check", false, true, shown.comfyRecoveryToken);
        expect(recovered.blockingReason?.code).not.toBe("comfy_retry_group_pending");
        expect(recovered.comfyRecoveryToken).toBeTruthy();

        await expect(current.start("check", true, false, recovered.comfyRecoveryToken)).resolves.toMatchObject({ stage: "completed" });
        expect(submit).toHaveBeenCalledTimes(sendsBeforeRetry + 1);
      });
    },
  );

  it("does not offer a new submission when the old job completed but its file cannot be retrieved", () => comfyTrial({
    runTask: onTheWire(async () => ({ id: "opaque-prompt-42", kind: "text_to_image", status: "queued", assets: [], raw: {} })),
    fetchTaskResult: async () => { throw new TypeError("the first connection was interrupted"); },
  }, async ({ begin, submit }) => {
    mocks.history = "success";
    mocks.viewFails = true;
    const first = begin();
    await expect(first.start("first")).resolves.toMatchObject({ stage: "ready_to_certify", blockingReason: { code: "comfy_certification_recovery_required" } });
    const next = begin();
    const shown = await next.start("retry");
    expect(shown).toMatchObject({
      stage: "ready_to_certify", blockingReason: { code: "comfy_previous_import_failed" },
    });
    mocks.viewFails = false;
    await expect(next.start("retry", false, true, shown.comfyRecoveryToken)).resolves.toMatchObject({ stage: "completed" });
    expect(submit).toHaveBeenCalledOnce();
    expect(mocks.decide).not.toHaveBeenCalled();
  }));

  it.each(["same revision", "expired revision"] as const)(
    "saves the displayed receipt A even if accepted B completes before the click (%s)", (revision) => {
    let submissions = 0;
    return comfyTrial({
      runTask: onTheWire(async () => ({ ...accepted(), id: ++submissions === 1 ? "prompt-a" : "prompt-b" })),
      fetchTaskResult: async () => { throw new TypeError("poll interrupted"); },
    }, async ({ begin, ledger, submit }) => {
      mocks.history = "missing";
      const a = begin();
      const b = begin();
      await a.start("a");
      const offer = await b.start("b");
      const approved = await b.start("b", true, false, offer.comfyRecoveryToken);
      const operationB = ledger.snapshot().operations.find((operation) => operation.remoteTaskId === "prompt-b")!;
      expect(operationB).toBeDefined();
      expect(approved.stage).toBe("ready_to_certify");

      mocks.history = "success";
      mocks.hiddenPrompts.add("prompt-b");
      mocks.viewFails = true;
      const recovered = begin();
      const shown = await recovered.start("save");
      expect(shown.blockingReason?.code).toBe("comfy_previous_import_failed");

      expect(shown.comfyRecoveryToken).toBeTruthy();
      mocks.hiddenPrompts.clear();
      mocks.viewFails = false;
      mocks.urls.length = 0;
      if (revision === "expired revision") {
        const original = a.operation("a")!;
        ledger.markReconciled(original.runId, {
          operationKey: original.operationKey, remoteTaskId: "prompt-a", expectedRevision: original.revision,
          now: new Date().toISOString(),
        });
        await expect(recovered.start("save", false, true, shown.comfyRecoveryToken)).resolves.toMatchObject({
          blockingReason: { code: "comfy_recovery_receipt_changed" },
        });
        expect(mocks.urls).toEqual([]);
        expect(submit).toHaveBeenCalledTimes(2);
        return;
      }
      await expect(recovered.start("save", false, true, shown.comfyRecoveryToken)).resolves.toMatchObject({ stage: "completed" });
      expect(mocks.urls.filter((url) => url.includes("/history/"))).toEqual(["http://127.0.0.1:8188/history/prompt-a"]);
      expect(ledger.getByRunId(operationB.runId)?.checkpoint).not.toBe("finalized");
      expect(submit).toHaveBeenCalledTimes(2);
    });
  });

  it("checks the accepted prompt's history when the creator retries from a new self-check", () => comfyTrial({
    runTask: onTheWire(async () => ({ id: "opaque-prompt-42", kind: "text_to_image", status: "queued", assets: [], raw: {} })),
    fetchTaskResult: async () => { throw new TypeError("the first connection was interrupted"); },
  }, async ({ begin, submit }) => {
    const first = begin();
    await expect(first.start("first")).resolves.toMatchObject({ stage: "ready_to_certify", blockingReason: { code: "comfy_certification_recovery_required" } });
    expect(first.operation("first")).toMatchObject({
      checkpoint: "submission_unknown",
      remoteTaskId: "opaque-prompt-42",
    });

    mocks.history = "success";
    mocks.urls.length = 0;
    const next = begin();
    const retry = await Promise.allSettled([next.start("retry")]);

    expect(mocks.urls).toContain("http://127.0.0.1:8188/history/opaque-prompt-42");
    expect(submit).toHaveBeenCalledOnce();
    expect(retry[0]).toMatchObject({ status: "fulfilled", value: { stage: "completed" } });
  }));

  // 上次交出去就退出了：重启后只去问那一单的结局，任何一种回答都不会再发一次 /prompt。
  it.each([
    ["success", "completed", "finalized", "watching"],
    ["success", "completed", "finalized", "settled"],
    ["success", "completed", "finalized", "finalized"],
    ["error", "failed", "cancelled", "watching"],
    // 连不上时原回执留着，恢复后同一下再点仍只查原单。
    ["offline", "completed", "finalized", "watching"],
  ] as const)("reconciles a submitted prompt through history/view after a fresh service boot without /prompt (history: %s, stage: %s, checkpoint: %s, crash: %s)", async (history, stage, checkpoint, crash) => {
    mocks.history = history;
    mocks.urls.length = 0;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-runtime-comfy-reconcile-"));
    const sessionsFile = path.join(root, "sessions.json");
    const operationsFile = path.join(root, "operations.json");
    const save = (target: string, state: unknown) => fs.writeFileSync(target, JSON.stringify(state));
    const first = new IntegrationSessionService({ filePath: sessionsFile, save });
    const created = first.begin({
      kind: "comfyui-workflow",
      name: "Recovery workflow",
      baseUrl: "http://127.0.0.1:8188",
    }, "codex");
    const submitted = first.submitWorkflow(
      created.id,
      created.revision,
      "codex",
      WORKFLOW,
      { outputNodeId: "1", outputKind: "image" },
    );
    const ready = first.resolveInput(submitted.id, submitted.revision, "codex", {});
    const key = "runtime-recovery-idempotency";
    const persisted = JSON.parse(fs.readFileSync(sessionsFile, "utf8")) as { sessions: Array<Record<string, unknown>> };
    const rawSession = persisted.sessions[0];
    rawSession.stage = "certifying";
    rawSession.startIdempotencyKey = key;
    rawSession.certifyingDeadlineAt = "2026-08-28T00:10:00.000Z";
    rawSession.config = { ...(rawSession.config as Record<string, unknown>), modelKey: "recovery-workflow" };
    rawSession.configDigest = sha(rawSession.config);
    save(sessionsFile, persisted);

    const contractDigest = sha({
      kind: "comfyui-workflow",
      sessionId: created.id,
      configDigest: rawSession.configDigest,
      selections: [],
      idempotencyKey: key,
    });
    const runId = `integration-${created.id}-${sha(key).slice(0, 24)}`;
    const ledger = new OperationLedger(operationsFile);
    const begun = ledger.begin({
      runId,
      contractDigest,
      idempotencyKey: `${created.id}:${key}`,
      lineageRootVendorKey: "comfyui-local",
      sourceVendorKey: "comfyui-local",
      selectedModels: [],
      leaseOwner: "test",
      leaseToken: "lease-token",
      attempt: 1,
      childRunRef: { runId, revisionDigest: contractDigest },
      providerIdempotency: "unknown",
      now: "2026-08-28T00:00:00.000Z",
    });
    if (!begun.operation) throw new Error("operation was not created");
    const operationKey = certificationModeOperationKey("recovery-workflow", "text_to_image", 1);
    const submitting = ledger.markSubmitting(runId, {
      operationKey,
      modelKey: "recovery-workflow",
      taskKind: "text_to_image",
      attempt: 1,
      providerIdempotency: "unknown",
      expectedRevision: begun.operation.revision,
      now: "2026-08-28T00:00:01.000Z",
    });
    ledger.markSubmitted(runId, {
      operationKey,
      remoteTaskId: "opaque-prompt-42",
      expectedRevision: submitting.revision,
      now: "2026-08-28T00:00:02.000Z",
    });

    if (crash !== "watching") {
      const accepted = ledger.getByRunId(runId)!;
      const settled = ledger.markSettled(runId, {
        operationKey, expectedRevision: accepted.revision,
        result: { ok: true, taskKind: "text_to_image" }, now: "2026-08-28T00:00:03.000Z",
      });
      if (crash === "finalized") ledger.markCheckpoint(runId, {
        checkpoint: "finalized", expectedRevision: settled.revision, now: "2026-08-28T00:00:04.000Z",
      });
    }

    const certification = {
      analyzeComfyWorkflow: vi.fn(async () => ({ ok: true as const, analysis: { suggested: {} }, convertedText: WORKFLOW })),
      prepareComfyWorkflow: vi.fn(() => ({
        graph: {},
        imported: { kind: "image", taskKind: "text_to_image", templatedGraph: {}, parameters: [] },
        binding: { outputNodeId: "1", outputKind: "image" },
        mapping: { create: { body: { prompt: JSON.parse(WORKFLOW) } } },
        model: {},
        parameters: [],
      })),
      reconcileComfyProduction: vi.fn(async (_prepared: unknown, promptId: string, deps: {
        readHistory: (id: string) => Promise<{ status: string; outputs?: Array<{ url: string; contentType: string }> }>;
        readView: (url: string) => Promise<unknown>;
        promote: (...args: unknown[]) => Promise<void> | void;
      }) => {
        if (mocks.history !== "success") return new ComfyUiConnector().reconcileProduction(_prepared as never, promptId, deps as never);
        const answer = await deps.readHistory(promptId);
        expect(answer.status).toBe("succeeded");
        const output = answer.outputs?.[0];
        if (!output) throw new Error("history output missing");
        await deps.readView(output.url);
        await deps.promote([], { promptId, prepared: _prepared });
      }),
    };
    const restarted = createRuntimeIntegrationSessionService({
      filePath: sessionsFile,
      // 认证运行时是必填依赖（缺席即静默失败的那一族，见 ComfyCertificationRuntime）。
      // 本例不走 ComfyUI 认证，注入会抛的桩：被调用到就说明用例走错了路。
      runTask: () => { throw new Error("runTask must not be reached in this case"); },
      fetchTaskResult: () => { throw new Error("fetchTaskResult must not be reached in this case"); },
      save,
      certification: certification as never,
      comfyOperationLedger: ledger,
    });

    if (crash !== "watching") {
      restarted.resumeInterrupted();
      restarted.stopWatchdog();
      const completed = restarted.get(ready.id, "codex");
      expect(completed).toMatchObject({ stage: "completed", childRunRef: { runId } });
      await expect(restarted.start(ready.id, completed.revision, "codex", key)).resolves.toMatchObject({ stage: "completed" });
      expect(ledger.getByRunId(runId)?.checkpoint).toBe("finalized");
      expect(mocks.urls).toEqual([]);
      expect(certification.reconcileComfyProduction).not.toHaveBeenCalled();
      return;
    }

    if (history === "success") {
      expect(restarted.resumeInterrupted()).toContain(ready.id);
      restarted.stopWatchdog();
      const paused = restarted.get(ready.id, "codex");
      expect(paused).toMatchObject({ stage: "ready_to_certify", blockingReason: { code: "comfy_certification_recovery_required" } });
      rawSession.revision = paused.revision;
    }
    if (history === "offline") {
      await expect(restarted.start(ready.id, Number(rawSession.revision), "codex", key)).resolves.toMatchObject({
        blockingReason: { code: "comfy_certification_recovery_required" },
      });
      expect(ledger.getByIdempotencyKey(`${created.id}:${key}`)?.checkpoint).toBe("submitted");
      mocks.history = "success";
    }
    const result = await restarted.start(ready.id, Number(rawSession.revision), "codex", key);
    expect(result.stage).toBe(stage);
    expect(certification.reconcileComfyProduction).toHaveBeenCalledTimes(history === "error" ? 0 : 1);
    expect(mocks.urls.some((url) => url.includes("/history/opaque-prompt-42"))).toBe(true);
    expect(mocks.urls.some((url) => url.includes("/view"))).toBe(history !== "error");
    expect(mocks.urls.some((url) => url.includes("/prompt"))).toBe(false);
    expect(ledger.getByIdempotencyKey(`${created.id}:${key}`)?.checkpoint).toBe(checkpoint);
  });
});
