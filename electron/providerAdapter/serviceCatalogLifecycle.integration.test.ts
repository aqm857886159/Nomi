import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompilerLanguageModel } from "./compiler";

let userDataRoot = "";

vi.mock("electron", () => ({
  app: {
    getPath: () => userDataRoot,
    getAppPath: () => process.cwd(),
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  },
}));

import {
  deleteModelCatalogVendor,
  listModelCatalogMappings,
  listModelCatalogModels,
  listModelCatalogVendors,
  readCatalog,
  mutateCatalog,
} from "../catalog/catalogStore";
import { CURRENT_CATALOG_VERSION, type CatalogState } from "../catalog/types";
import { ProviderAdapterService, type ProviderAdapterServiceDependencies } from "./service";
import { defaultCatalog } from "./serviceCatalog";
import { ProviderAdapterStore } from "./store";
import { verifyAdapterMode } from "./verifier";
import type { ProviderAdapterDraft } from "./types";
import { resolveExecutableNodeFromCatalog } from "../../src/workbench/generationCanvas/runner/catalogTaskResolve";
import type { GenerationCanvasNode } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";
import { ConnectionCertificationService } from "../integrationCertification/service";
import { HttpProviderConnector } from "../integrationCertification/httpConnector";
import { certificationModeOperationKey } from "../integrationCertification/modeIdentity";
import { OperationLedger } from "../integrationCertification/operationLedger";
import { safeCertificationIpcError } from "./ipcValidationError";

const now = "2026-08-28T00:00:00.000Z";
const rootVendorKey = "active-provider";
const targetModelKey = "image-v1";
const siblingModelKey = "video-sibling";
const textModelKey = "deepseek-v4-pro";

function encryptedCredential(vendorKey: string, value: string) {
  return {
    vendorKey,
    apiKey: Buffer.from(value).toString("base64"),
    enc: "safeStorage" as const,
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };
}

function seedPublishedCatalog(): void {
  const state: CatalogState = {
    version: CURRENT_CATALOG_VERSION,
    vendors: [
      {
        key: rootVendorKey,
        name: "Active Provider",
        enabled: true,
        baseUrlHint: "https://active.example.test/v1",
        authType: "bearer",
        providerKind: "openai-compatible",
        createdAt: now,
        updatedAt: now,
      },
    ],
    models: [
      {
        vendorKey: rootVendorKey,
        modelKey: targetModelKey,
        labelZh: "Image V1",
        kind: "image",
        enabled: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        vendorKey: rootVendorKey,
        modelKey: siblingModelKey,
        labelZh: "Video sibling",
        kind: "video",
        enabled: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
    mappings: [
      {
        id: "source-image",
        vendorKey: rootVendorKey,
        modelKey: targetModelKey,
        taskKind: "text_to_image",
        name: "source image",
        enabled: true,
        create: { method: "POST", path: "/source-image" },
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "source-video",
        vendorKey: rootVendorKey,
        modelKey: siblingModelKey,
        taskKind: "text_to_video",
        name: "source video",
        enabled: true,
        create: { method: "POST", path: "/source-video" },
        createdAt: now,
        updatedAt: now,
      },
    ],
    apiKeysByVendor: { [rootVendorKey]: encryptedCredential(rootVendorKey, "active-key") },
  };
  fs.writeFileSync(path.join(userDataRoot, "model-catalog.json"), JSON.stringify(state), "utf8");
}

function seedUnpublishedTextCatalog(): void {
  const state: CatalogState = {
    version: CURRENT_CATALOG_VERSION,
    vendors: [
      {
        key: rootVendorKey,
        name: "APIMart",
        // Credential writes de-publish the known vendor before the user enters
        // the canonical certification flow. Promotion must still target this
        // stable key once chat verification succeeds.
        enabled: false,
        baseUrlHint: "https://api.apimart.ai/v1",
        authType: "bearer",
        providerKind: "openai-compatible",
        createdAt: now,
        updatedAt: now,
      },
    ],
    models: [
      {
        vendorKey: rootVendorKey,
        modelKey: textModelKey,
        labelZh: textModelKey,
        kind: "text",
        enabled: false,
        meta: { adapter: { state: "unverified", modes: [], updatedAt: now } },
        createdAt: now,
        updatedAt: now,
      },
    ],
    mappings: [],
    apiKeysByVendor: { [rootVendorKey]: encryptedCredential(rootVendorKey, "apimart-key") },
  };
  fs.writeFileSync(path.join(userDataRoot, "model-catalog.json"), JSON.stringify(state), "utf8");
}

function candidateDraft(): ProviderAdapterDraft {
  return {
    provider: { baseUrl: "https://candidate.example.test/v2", authType: "bearer", providerKind: "openai-compatible" },
    sources: [{ url: "https://candidate.example.test/docs", evidence: "API reference" }],
    models: [
      {
        modelKey: targetModelKey,
        labelZh: "Image V1 candidate",
        kind: "image",
        modes: [
          {
            taskKind: "text_to_image",
            create: { method: "POST", path: "/candidate-image", body: { prompt: "{{request.prompt}}" } },
            sourceUrls: ["https://candidate.example.test/docs"],
          },
        ],
      },
    ],
  };
}

function serviceDependencies(
  overrides: Partial<ProviderAdapterServiceDependencies> = {},
): Partial<ProviderAdapterServiceDependencies> {
  return {
    catalog: defaultCatalog,
    schedule: () => {},
    discover: async () => ({
      sources: [{ url: "https://candidate.example.test/docs", text: "API reference" }],
      corpus: "API reference",
    }),
    resolveLanguageModels: () => [{} as CompilerLanguageModel],
    compile: async () => ({ draft: candidateDraft(), failures: [] }),
    verify: async ({ mode }) => ({
      ok: false,
      taskKind: mode.taskKind,
      stage: "contract" as const,
      selfCheckReason: "no_channel" as const,
      error: "provider rejected candidate",
    }),
    now: () => now,
    id: () => "run-real-failure",
    ...overrides,
  };
}

async function startCandidate(service: ProviderAdapterService) {
  const run = await service.start({
    catalogVendorKey: rootVendorKey,
    vendorName: "Candidate Provider",
    baseUrl: "https://candidate.example.test/v2",
    apiKey: "candidate-key",
    authType: "bearer",
    providerKind: "openai-compatible",
    models: [{ modelKey: targetModelKey, labelZh: "Image V1 candidate", kind: "image" }],
    certification: {
      contractDigest: "a".repeat(64),
      idempotencyKey: "catalog-lifecycle-candidate",
      remoteIdempotency: "unknown",
    },
  });
  mutateCatalog((tx) => tx.upsertMapping({
    vendorKey: run.vendorKey,
    modelKey: targetModelKey,
    taskKind: "text_to_image",
    name: "staged candidate mapping",
    enabled: false,
    create: { method: "POST", path: "/staged-candidate" },
  }));
  return run;
}

function expectOnlyActiveSourceRemains(sourceBefore: CatalogState, candidateVendorKey: string): void {
  const after = readCatalog();
  expect(after.vendors.filter((vendor) => vendor.key === rootVendorKey)).toEqual(sourceBefore.vendors);
  expect(after.models.filter((model) => model.vendorKey === rootVendorKey)).toEqual(sourceBefore.models);
  expect(after.mappings.filter((mapping) => mapping.vendorKey === rootVendorKey)).toEqual(sourceBefore.mappings);
  expect(after.apiKeysByVendor[rootVendorKey]).toEqual(sourceBefore.apiKeysByVendor[rootVendorKey]);
  expect(after.vendors.some((vendor) => vendor.key === candidateVendorKey)).toBe(false);
  expect(after.models.some((model) => model.vendorKey === candidateVendorKey)).toBe(false);
  expect(after.mappings.some((mapping) => mapping.vendorKey === candidateVendorKey)).toBe(false);
  expect(after.apiKeysByVendor[candidateVendorKey]).toBeUndefined();
}

beforeEach(() => {
  userDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-adapter-real-lifecycle-"));
  seedPublishedCatalog();
});

afterEach(() => {
  fs.rmSync(userDataRoot, { recursive: true, force: true });
});

describe("ProviderAdapterService real catalog candidate lifecycle", () => {
  it("re-publishes a verified text chat mode on a de-published seeded vendor", async () => {
    seedUnpublishedTextCatalog();
    const service = new ProviderAdapterService(
      new ProviderAdapterStore(path.join(userDataRoot, "provider-adapters.json")),
      serviceDependencies({
        id: () => "run-real-text",
        verify: async ({ mode }) => ({ ok: true, taskKind: mode.taskKind }),
      }),
    );

    const started = await service.start({
      catalogVendorKey: rootVendorKey,
      vendorName: "APIMart",
      baseUrl: "https://api.apimart.ai/v1",
      apiKey: "apimart-key",
      authType: "bearer",
      providerKind: "openai-compatible",
      models: [{ modelKey: textModelKey, labelZh: textModelKey, kind: "text" }],
      certification: {
        contractDigest: "f".repeat(64),
        idempotencyKey: "real-text-promotion",
        remoteIdempotency: "unsupported",
      },
    });

    await service.executeRun(started.id);

    expect(service.getRun(started.id)?.stage).toBe("completed");
    expect(readCatalog().models.find((model) => model.modelKey === textModelKey)).toMatchObject({
      vendorKey: rootVendorKey,
      enabled: true,
      meta: {
        adapter: {
          state: "verified",
          activeRevision: expect.stringMatching(/^adapter-revision-/),
          publicationModes: ["chat"],
        },
      },
    });
    expect(readCatalog().vendors.find((vendor) => vendor.key === rootVendorKey)).toMatchObject({ enabled: true });
    expect(listModelCatalogModels({ vendorKey: rootVendorKey })).toEqual([
      expect.objectContaining({
        modelKey: textModelKey,
        enabled: true,
        published: true,
        publishedModes: ["chat"],
        meta: expect.objectContaining({
          adapter: expect.objectContaining({ state: "verified", publicationModes: ["chat"] }),
        }),
      }),
    ]);
  });

  it("preserves a manually disabled text model when chat verification fails", async () => {
    seedUnpublishedTextCatalog();
    const service = new ProviderAdapterService(
      new ProviderAdapterStore(path.join(userDataRoot, "provider-adapters.json")),
      serviceDependencies({
        id: () => "run-real-text-failed",
        verify: async ({ mode }) => ({ ok: false, taskKind: mode.taskKind, stage: "contract" as const, selfCheckReason: "no_channel" as const, error: "provider rejected" }),
      }),
    );

    const started = await service.start({
      catalogVendorKey: rootVendorKey,
      vendorName: "APIMart",
      baseUrl: "https://api.apimart.ai/v1",
      apiKey: "apimart-key",
      authType: "bearer",
      providerKind: "openai-compatible",
      models: [{ modelKey: textModelKey, labelZh: textModelKey, kind: "text" }],
      certification: {
        contractDigest: "e".repeat(64),
        idempotencyKey: "real-text-failure",
        remoteIdempotency: "unsupported",
      },
    });

    await service.executeRun(started.id);

    expect(service.getRun(started.id)?.stage).toBe("failed");
    expect(readCatalog().vendors.find((vendor) => vendor.key === rootVendorKey)).toMatchObject({ enabled: true });
    expect(listModelCatalogModels({ vendorKey: rootVendorKey })).toEqual([
      expect.objectContaining({ modelKey: textModelKey, enabled: false, published: false, publishedModes: [] }),
    ]);
  });

  it("resolves the real manual-existing and programmatic HTTP entries to one canonical run", async () => {
    let sequence = 0;
    const provider = new ProviderAdapterService(
      new ProviderAdapterStore(path.join(userDataRoot, "provider-adapters.json")),
      serviceDependencies({ id: () => `run-entry-${++sequence}` }),
    );
    const certification = new ConnectionCertificationService({ http: new HttpProviderConnector(provider) });
    const models = [{ modelKey: targetModelKey, labelZh: "Image V1", kind: "image" as const }];
    const manual = await certification.startExistingHttp({
      entryPoint: "manual-ui",
      idempotencyKey: "same-user-confirmation",
      vendorKey: rootVendorKey,
      models,
    });
    expect(manual.ok).toBe(true);
    if (!manual.ok) throw new Error("manual entry failed");
    const programmatic = await certification.startHttp({
      entryPoint: "programmatic-session",
      idempotencyKey: "same-user-confirmation",
      connection: {
        catalogVendorKey: rootVendorKey,
        vendorName: "Active Provider",
        baseUrl: "https://active.example.test/v1",
        apiKey: "active-key",
        authType: "bearer",
        providerKind: "openai-compatible",
        models,
      },
    });

    expect(programmatic.id).toBe(manual.run.id);
    expect(programmatic.childRunRef).toEqual(manual.run.childRunRef);
    expect(provider.listRuns()).toHaveLength(1);
    expect(programmatic).toMatchObject({ lineageRootVendorKey: rootVendorKey });
  });

  it.each(["same", "url", "purpose"] as const)(
    "retries only unfinished models after cancellation when publication still matches (%s)",
    async (change) => {
      const pending = "image-v2";
      const original = readCatalog().mappings.find((row) => row.vendorKey === rootVendorKey && row.modelKey === targetModelKey);
      expect(original).toBeDefined();
      const compiled: string[] = [];
      let sequence = 0;
      let cancelRunId: string | undefined;
      let beforeCancel: unknown;
      const provider: ProviderAdapterService = new ProviderAdapterService(
        new ProviderAdapterStore(path.join(userDataRoot, "provider-adapters.json")),
        serviceDependencies({
          id: () => `retry-batch-${++sequence}`,
          compile: async ({ selectedModels, providerBaseUrl }) => {
            const key = selectedModels[0].modelKey;
            compiled.push(key);
            const draft = candidateDraft();
            draft.provider.baseUrl = providerBaseUrl;
            draft.models[0].modelKey = key;
            const mode = draft.models[0].modes[0];
            mode.create.response_mapping = { image_url: "data.0.url" };
            if (change === "purpose" && key === targetModelKey) {
              mode.taskKind = "image_edit";
              mode.referenceParam = "image";
              mode.referenceShape = "single";
              mode.create.body = { prompt: "{{request.prompt}}", image: "{{request.params.image}}" };
            }
            return { draft, failures: [] };
          },
          verify: async (input) => {
            if (input.model.modelKey === pending && cancelRunId) {
              beforeCancel = provider.getRun(cancelRunId)?.models;
              provider.cancel(cancelRunId);
            }
            return verifyAdapterMode(input);
          },
        }),
      );
      const certification = new ConnectionCertificationService({ http: new HttpProviderConnector(provider) });
      const first = await certification.startHttp({
        entryPoint: "manual-ui",
        idempotencyKey: "batch-first",
        connection: {
          catalogVendorKey: rootVendorKey,
          vendorName: "Active Provider",
          baseUrl: change === "url" ? "https://active.example.test/v2" : "https://active.example.test/v1",
          apiKey: "active-key",
          authType: "bearer",
          providerKind: "openai-compatible",
          // 新写入的型号在目录最前，检查顺序为 image-v1 → image-v2。
          models: [pending, targetModelKey].map((modelKey) => ({ modelKey, kind: "image" as const })),
        },
      });
      cancelRunId = first.id;
      await provider.executeRun(first.id);
      cancelRunId = undefined;
      expect(beforeCancel).toMatchObject([
        { modelKey: targetModelKey, modes: [{ state: "verified" }] },
        { modelKey: pending, modes: [{ state: "testing" }] },
      ]);
      expect(provider.getRun(first.id)).toMatchObject({
        stage: "cancelled",
        models: [
          { modelKey: targetModelKey, modes: [{ state: "verified" }] },
          { modelKey: pending, modes: [{ state: "failed" }] },
        ],
      });
      expect(compiled).toEqual([targetModelKey, pending]);
      const retry = await certification.retryHttp({ runId: first.id, idempotencyKey: "batch-retry" });
      if (!retry.ok) throw new Error(retry.code);
      const expected = change === "same" ? [pending] : [pending, targetModelKey];
      expect(retry.run.selectedModelKeys).toEqual(expected);
      if (change === "same") {
        await provider.executeRun(retry.run.id);
        expect(compiled).toEqual([targetModelKey, pending, pending]);
        expect(provider.getRun(retry.run.id)?.stage).toBe("completed");
        expect(readCatalog().mappings.find((row) => row.vendorKey === rootVendorKey && row.modelKey === targetModelKey)).toEqual(original);
      }
    },
  );

  it("retries a cleaned failed revision from its lineage source and publishes the new revision", async () => {
    let sequence = 0;
    let verification = 0;
    const provider = new ProviderAdapterService(
      new ProviderAdapterStore(path.join(userDataRoot, "provider-adapters.json")),
      serviceDependencies({
        id: () => `run-retry-${++sequence}`,
        verify: (async ({ mode }) => ({
          ok: ++verification > 1,
          taskKind: mode.taskKind,
          stage: "contract",
          selfCheckReason: "no_channel",
          ...(verification > 1
            ? { artifactUrl: "https://result.example.test/image.png" }
            : { error: "first revision failed" }),
        })) as ProviderAdapterServiceDependencies["verify"],
      }),
    );
    const certification = new ConnectionCertificationService({ http: new HttpProviderConnector(provider) });
    const first = await certification.startExistingHttp({
      entryPoint: "manual-ui",
      idempotencyKey: "lifecycle-first",
      vendorKey: rootVendorKey,
      models: [{ modelKey: targetModelKey, labelZh: "Image V1", kind: "image" }],
    });
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error("first start failed");
    await provider.executeRun(first.run.id);
    expect(provider.getRun(first.run.id)).toMatchObject({ stage: "failed", lineageRootVendorKey: rootVendorKey });
    expect(readCatalog().vendors.some((vendor) => vendor.key === first.run.vendorKey)).toBe(false);

    const retried = await certification.retryHttp({
      runId: first.run.id,
      idempotencyKey: "lifecycle-retry",
    });
    expect(retried.ok).toBe(true);
    if (!retried.ok) throw new Error("retry start failed");
    expect(retried.run.id).not.toBe(first.run.id);
    expect(retried.run.lineageRootVendorKey).toBe(rootVendorKey);
    expect(retried.run.selectedModelKeys).toEqual([targetModelKey]);
    await provider.executeRun(retried.run.id);
    expect(provider.getRun(retried.run.id)).toMatchObject({ stage: "completed", lineageRootVendorKey: rootVendorKey });
    expect(
      listModelCatalogModels({ vendorKey: retried.run.vendorKey }).find((model) => model.modelKey === targetModelKey),
    ).toMatchObject({ enabled: true, published: true });
  });

  it("cleans a fully failed candidate through the real service path without changing active source or sibling", async () => {
    const sourceBefore = readCatalog();
    const service = new ProviderAdapterService(
      new ProviderAdapterStore(path.join(userDataRoot, "provider-adapters.json")),
      serviceDependencies(),
    );
    const started = await startCandidate(service);

    await service.executeRun(started.id);

    expect(service.getRun(started.id)?.stage).toBe("failed");
    expectOnlyActiveSourceRemains(sourceBefore, started.vendorKey);
  });

  // 自检不向上游提交任何东西，所以卡住的自检**不再是「不知道有没有落地」**（没有一分钱在外面）——
  // 它就是超时，按失败清理即可。仍然保住的那条边界：清掉的只有这次的候选克隆，
  // **用户原来那条连接一个字节都不动**。
  it("cleans a timed-out candidate without touching the active source", async () => {
    const sourceBefore = readCatalog();
    const service = new ProviderAdapterService(
      new ProviderAdapterStore(path.join(userDataRoot, "provider-adapters.json")),
      serviceDependencies({
        batchTimeoutMs: 5,
        verifyTimeoutMs: 1_000,
        verify: () => new Promise(() => {}),
        id: () => "run-real-timeout",
      }),
    );
    const started = await startCandidate(service);

    await service.executeRun(started.id);

    expect(service.getRun(started.id)).toMatchObject({ stage: "timed_out" });
    expectOnlyActiveSourceRemains(sourceBefore, started.vendorKey);
  });

  it("cancels and cleans a staged candidate idempotently before provider execution", async () => {
    const sourceBefore = readCatalog();
    const service = new ProviderAdapterService(
      new ProviderAdapterStore(path.join(userDataRoot, "provider-adapters.json")),
      serviceDependencies({ id: () => "run-real-cancel" }),
    );
    const started = await startCandidate(service);

    expect(service.cancel(started.id)?.stage).toBe("cancelled");
    expect(service.cancel(started.id)?.stage).toBe("cancelled");

    expectOnlyActiveSourceRemains(sourceBefore, started.vendorKey);
  });

  const competingCandidate = {
    catalogVendorKey: rootVendorKey,
    vendorName: "New candidate",
    baseUrl: "https://candidate.example.test/v2",
    apiKey: "new-candidate-key",
    authType: "bearer" as const,
    providerKind: "openai-compatible" as const,
    models: [{ modelKey: targetModelKey, labelZh: "Image V1 candidate", kind: "image" as const }],
    certification: {
      contractDigest: "b".repeat(64),
      idempotencyKey: "catalog-lifecycle-competing-candidate",
      remoteIdempotency: "unknown" as const,
    },
  };

  // 早期版本的接入真的会交东西给供应商；那样的一条还在账上没有下文时，新的一次接入照旧被挡，取消也不装作撤成了。
  it("blocks a competing lineage revision while an earlier version's provider create is still unresolved", async () => {
    let sequence = 0;
    const store = new ProviderAdapterStore(path.join(userDataRoot, "provider-adapters.json"));
    const older = await startCandidate(new ProviderAdapterService(store, serviceDependencies({ id: () => `run-real-${++sequence}` })));
    const ledger = new OperationLedger(store.integrationCertificationPath("operations.json"));
    ledger.markSubmitting(older.id, {
      operationKey: certificationModeOperationKey(targetModelKey, "text_to_image", 1),
      modelKey: targetModelKey, taskKind: "text_to_image", attempt: 1, providerIdempotency: "unknown",
      expectedRevision: ledger.getByRunId(older.id)!.revision, now,
    });
    const service = new ProviderAdapterService(store, serviceDependencies({ id: () => `run-real-${++sequence}` }));

    await expect(service.start(competingCandidate)).rejects.toThrowError(/unresolved remote submission/i);
    expect(service.cancel(older.id)).toMatchObject({
      stage: "reconciling",
      recovery: { reasonCode: expect.stringMatching(/^submission_/) },
    });
    expect(readCatalog().vendors.some((vendor) => vendor.key === older.vendorKey)).toBe(true);
    expect(service.listRuns().filter((run) => run.activeRevision)).toEqual([]);
  });

  // 自检整件在本机做完，没有东西交出去：换一份说明卡重来不该被它挡住，它晚到的结果也不能回来盖掉新的。
  it("lets a new candidate replace one that is still in its local self-check", async () => {
    let sequence = 0;
    // 等「旧候选真的走到 verify」用它自己发的信号，不轮询：vi.waitFor 默认 1s 预算在满载 CI 上不够
    // （2026-09-24 RC 36010368891 第 1 次运行在全量 14,804 条测试下红过一次）。上限由 testTimeout 兜。
    let reachedVerify!: (signal: AbortSignal | undefined) => void;
    const verifyReached = new Promise<AbortSignal | undefined>((resolve) => { reachedVerify = resolve; });
    const service = new ProviderAdapterService(
      new ProviderAdapterStore(path.join(userDataRoot, "provider-adapters.json")),
      serviceDependencies({
        id: () => `run-real-${++sequence}`,
        verify: ({ signal }) => { reachedVerify(signal); return new Promise(() => {}); },
        verifyTimeoutMs: 60_000,
      }),
    );
    const older = await startCandidate(service);
    const olderWork = service.executeRun(older.id);
    const oldVerifySignal = await verifyReached;

    const newer = await service.start(competingCandidate);

    expect(newer.id).not.toBe(older.id);
    expect(oldVerifySignal?.aborted).toBe(true);
    await olderWork;
    expect(service.getRun(older.id)).toBeUndefined();
    expect(service.getRun(newer.id)?.stage).toBe(newer.stage);
    expect(service.listRuns().filter((run) => run.activeRevision)).toEqual([]);
  });

  it("restores every predecessor mode and old-node route after deleting a partial promotion", async () => {
    mutateCatalog((tx) => tx.upsertMapping({
      vendorKey: rootVendorKey,
      modelKey: targetModelKey,
      taskKind: "image_edit",
      name: "source edit",
      enabled: true,
      create: { method: "POST", path: "/source-edit" },
    }));
    const partialDraft: ProviderAdapterDraft = {
      ...candidateDraft(),
      models: [
        {
          ...candidateDraft().models[0],
          modes: [
            candidateDraft().models[0].modes[0],
            {
              taskKind: "image_edit",
              create: {
                method: "POST",
                path: "/candidate-edit",
                body: { image: "{{request.params.referenceImages}}" },
              },
              sourceUrls: ["https://candidate.example.test/docs"],
            },
          ],
        },
      ],
    };
    const service = new ProviderAdapterService(
      new ProviderAdapterStore(path.join(userDataRoot, "provider-adapters.json")),
      serviceDependencies({
        id: () => "run-real-partial",
        compile: async () => ({ draft: partialDraft, failures: [] }),
        verify: async ({ mode }) =>
          mode.taskKind === "text_to_image"
            ? { ok: true as const, taskKind: mode.taskKind }
            : { ok: false as const, taskKind: mode.taskKind, stage: "contract" as const, selfCheckReason: "no_channel" as const, error: "edit rejected" },
      }),
    );
    const started = await startCandidate(service);

    await service.executeRun(started.id);

    expect(service.getRun(started.id)?.stage).toBe("partial");
    expect(listModelCatalogMappings({ vendorKey: started.vendorKey })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ taskKind: "text_to_image", enabled: true }),
        expect.objectContaining({ taskKind: "image_edit", enabled: false }),
      ]),
    );
    expect(listModelCatalogModels({ vendorKey: started.vendorKey })[0]).toMatchObject({
      published: true,
      publishedModes: ["text_to_image"],
      meta: { adapter: { publicationModes: ["text_to_image"] } },
    });
    expect(
      listModelCatalogModels({ vendorKey: rootVendorKey }).find((model) => model.modelKey === targetModelKey),
    ).toMatchObject({
      enabled: false,
      published: false,
      publishedModes: [],
      meta: { adapter: { publicationModes: [] } },
    });

    deleteModelCatalogVendor(started.vendorKey);

    expect(listModelCatalogMappings({ vendorKey: rootVendorKey })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          taskKind: "text_to_image",
          enabled: true,
          create: { path: "/source-image", method: "POST" },
        }),
        expect.objectContaining({
          taskKind: "image_edit",
          enabled: true,
          create: { path: "/source-edit", method: "POST" },
        }),
      ]),
    );
    expect(
      listModelCatalogModels({ vendorKey: rootVendorKey }).find((model) => model.modelKey === targetModelKey),
    ).toMatchObject({ enabled: true, published: true, publishedModes: ["text_to_image", "image_edit"] });
    const oldNode: GenerationCanvasNode = {
      id: "old-image-node",
      kind: "image",
      title: "",
      position: { x: 0, y: 0 },
      meta: { modelVendor: rootVendorKey, vendor: rootVendorKey, modelKey: targetModelKey },
    };
    const resolved = await resolveExecutableNodeFromCatalog(oldNode, {
      listCatalogVendors: async () => listModelCatalogVendors(),
      listCatalogModels: async () => listModelCatalogModels({ kind: "image", enabled: true }),
    });
    expect(resolved.meta).toMatchObject({ modelVendor: rootVendorKey, modelKey: targetModelKey });
  });

  it("preserves ByteString invalid-character message across ConnectionCertificationService.configureHttpConnection + safeCertificationIpcError", () => {
    const adapter = new ProviderAdapterService(
      new ProviderAdapterStore(path.join(userDataRoot, "provider-adapters.json")),
      serviceDependencies(),
    );
    const certification = new ConnectionCertificationService({ http: new HttpProviderConnector(adapter) });
    let thrown: unknown;
    try {
      certification.configureHttpConnection({
        vendorName: "NewAPI Mock",
        baseUrl: "http://localhost:8798",
        apiKey: "衣sk-badkey",
        authType: "bearer",
        providerKind: "openai-compatible",
        models: [],
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    const ipcError = safeCertificationIpcError(thrown, "Connection configuration failed");
    expect(ipcError).toContain("含非法字符");
    expect(ipcError).toContain("「衣」");
    expect(ipcError).toContain("34915");
    expect(ipcError).not.toBe("Connection configuration failed");
    expect(ipcError).not.toContain("衣sk-badkey");
  });
});
