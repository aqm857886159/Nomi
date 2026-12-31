import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compileProviderAdapter, type CompilerLanguageModel, type SelectedModel } from "./compiler";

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
  upsertModelCatalogVendor,
} from "../catalog/catalogStore";
import { upsertRendererCatalogModel } from "../catalog/rendererCatalogMutation";
import { providerProxyUrl } from "../providerNetwork";
import { CURRENT_CATALOG_VERSION, type CatalogState } from "../catalog/types";
import { ProviderAdapterService, type ProviderAdapterServiceDependencies } from "./service";
import { registerDeclaredProvider } from "../catalog/declaredProviderRegistration";
import { AdapterPromotionRecoveryRequiredError } from "../integrationCertification/providerAdapterCoordinator";
import { PromotionJournal } from "../integrationCertification/promotionJournal";
import { validateProviderAdapterDraft } from "./validator";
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

  // 兼容旧修订夹具，故意让旧卡缺少产物映射。真实编译路径见下方跨修订用例。
  it.each(["single", "batch", "omitted"] as const)(
    "retries only the missing mode after reopening a partially published model (%s)",
    async (entry) => {
      const file = path.join(userDataRoot, "provider-adapters.json");
      const compiled: unknown[] = [];
      const checked: string[] = [];
      let sequence = 0;
      const open = () => new ProviderAdapterService(new ProviderAdapterStore(file), serviceDependencies({
        id: () => `retry-mode-${++sequence}`,
        compile: async ({ selectedModels, providerBaseUrl }) => {
          const retrying = compiled.length > 0;
          compiled.push(selectedModels);
          const draft = candidateDraft();
          draft.provider.baseUrl = providerBaseUrl;
          const model = draft.models[0];
          const original = model.modes[0];
          original.create.response_mapping = { image_url: "data.0.url" };
          // A second answer cannot rewrite a passing route, even if it ignores the requested scope.
          if (retrying) original.create.path = "/wrong-replacement";
          if (entry !== "omitted" || compiled.length !== 2) model.modes.push({
            taskKind: "image_edit",
            referenceParam: "image",
            referenceShape: "single",
            create: {
              method: "POST",
              path: "/candidate-edit",
              body: { prompt: "{{request.prompt}}", image: "{{request.params.image}}" },
              ...(retrying ? { response_mapping: { image_url: "data.0.url" } } : {}),
            },
            sourceUrls: original.sourceUrls,
          });
          // The normal repair returns only the missing mode.
          if (retrying && entry === "single") model.modes.shift();
          return { draft, failures: [] };
        },
        verify: async (input) => {
          checked.push(input.mode.taskKind);
          return verifyAdapterMode(input);
        },
      }));
      const connect = (provider: ProviderAdapterService) =>
        new ConnectionCertificationService({ http: new HttpProviderConnector(provider) });
      const first = open();
      const start = await connect(first).startExistingHttp({
        entryPoint: "manual-ui", idempotencyKey: "mode-first", vendorKey: rootVendorKey,
        models: [{ modelKey: targetModelKey, kind: "image" }],
      });
      if (!start.ok) throw new Error(start.code);
      await first.executeRun(start.run.id);
      const partial = first.getRun(start.run.id);
      expect(partial).toMatchObject({ stage: "partial", models: [{ modes: [
        { taskKind: "text_to_image", state: "verified" }, { taskKind: "image_edit", state: "failed" },
      ] }] });
      const active = (vendorKey: string) => readCatalog().mappings.find((row) =>
        row.vendorKey === vendorKey && row.modelKey === targetModelKey && row.taskKind === "text_to_image" && row.enabled);
      const saved = active(start.run.vendorKey);
      expect(saved?.create.path).toBe("/candidate-image");
      const retry = await connect(open()).retryHttp({
        runId: start.run.id, idempotencyKey: "mode-again",
        ...(entry === "single" ? { modelKey: targetModelKey } : {}),
      });
      if (!retry.ok) throw new Error(retry.code);
      expect(retry.run).not.toHaveProperty("modeRetry");
      const resumed = open();
      await resumed.executeRun(retry.run.id);
      expect(compiled).toHaveLength(2);
      expect(compiled[1]).toMatchObject([{ modelKey: targetModelKey, taskKinds: ["image_edit"] }]);
      expect(checked).toEqual(["text_to_image", "image_edit", ...(entry === "omitted" ? [] : ["image_edit"])]);
      expect(resumed.getRun(start.run.id)).toEqual(partial);
      if (entry === "omitted") {
        expect(resumed.getRun(retry.run.id)).toMatchObject({
          stage: "failed", modeRetry: { runId: start.run.id, modelKeys: [targetModelKey] },
        });
        expect(active(start.run.vendorKey)).toEqual(saved);
        const again = await connect(resumed).retryHttp({ runId: retry.run.id, idempotencyKey: "mode-recover" });
        if (!again.ok) throw new Error(again.code);
        await resumed.executeRun(again.run.id);
        expect(compiled[2]).toMatchObject([{ modelKey: targetModelKey, taskKinds: ["image_edit"] }]);
        expect(checked).toEqual(["text_to_image", "image_edit", "image_edit"]);
        expect(resumed.getRun(again.run.id)?.stage).toBe("completed");
        expect(active(again.run.vendorKey)?.create).toEqual(saved?.create);
        return;
      }
      expect(resumed.getRun(retry.run.id)).toMatchObject({ stage: "completed", models: [{ modes: [
        partial!.models[0].modes[0], { taskKind: "image_edit", state: "verified" },
      ] }] });
      expect(active(retry.run.vendorKey)?.create).toEqual(saved?.create);
      expect(listModelCatalogModels({ vendorKey: retry.run.vendorKey }).find((row) => row.modelKey === targetModelKey))
        .toMatchObject({ enabled: true, publishedModes: ["text_to_image", "image_edit"] });
      const stale = await connect(resumed).retryHttp({ runId: start.run.id, idempotencyKey: "mode-stale" });
      expect(stale.ok).toBe(false);
      expect(active(retry.run.vendorKey)?.create).toEqual(saved?.create);
    },
  );

  type RetryHooks = { catalog?: typeof defaultCatalog; onCompiled?: () => void };
  async function partialImageFixture(scenario?: "mixed batch" | "shared default" | "passed sibling" | "failed sibling" | "repaired default" | "conflicting default") {
    const other = "image-v2";
    const mixed = scenario === "mixed batch" || scenario === "passed sibling" || scenario === "failed sibling";
    const failedSibling = (key: string) => scenario === "failed sibling" && key === targetModelKey;
    const passesInitially = (key: string) => scenario === "passed sibling" && key === targetModelKey;
    const keys = mixed ? [targetModelKey, other] : [targetModelKey];
    const file = path.join(userDataRoot, "provider-adapters.json");
    const compiled: SelectedModel[] = [];
    const checked: string[] = [];
    let sequence = 0;
    // 每次重开都从盘上读任务。编译、参数校验、发布走实际路径，只替换模型的文字回答。
    const open = (round: number, { catalog = defaultCatalog, onCompiled }: RetryHooks = {}) => new ProviderAdapterService(new ProviderAdapterStore(file), serviceDependencies({
      catalog,
      id: () => `partial-${keys.length}-${++sequence}`,
      resolveLanguageModels: () => [{ providerId: "compiler", modelId: "fixture" } as CompilerLanguageModel],
      compile: async (input) => {
        const [selected] = input.selectedModels;
        compiled.push(selected);
        const sourceUrls = [input.docs[0].url];
        const response_mapping = { image_url: "data.0.url" };
        const replaceQuality = scenario === "repaired default" || scenario === "conflicting default";
        const quality = replaceQuality || scenario === "shared default" ? { quality: "{{request.params.quality}}" } : {};
        const edit = {
          taskKind: "image_edit", referenceParam: "image", referenceShape: "single", sourceUrls,
          create: { method: "POST", path: "/edit", response_mapping,
            body: { prompt: "{{request.prompt}}", image: "{{request.params.image}}", ...quality } },
        };
        const contract = {
          modes: round === 0 ? [{
            taskKind: "text_to_image", sourceUrls,
            create: { method: "POST", path: "/original", response_mapping,
              body: { prompt: "{{request.prompt}}", ...(scenario === "repaired default" ? {} : quality) } },
          }, edit] : [edit],
          ...(replaceQuality || (scenario === "shared default" && round > 0) ? { parameters: [{
            key: "quality", label: "Quality", type: "select", default: round ? "high" : "low",
            options: [{ value: "high", label: "High" }, { value: "low", label: "Low" }],
          }] } : {}),
        };
        const answer = await compileProviderAdapter(input, { generate: async () => ({ text: JSON.stringify(contract) }) });
        onCompiled?.();
        return answer;
      },
      verifyTimeoutMs: 20,
      verify: (input) => {
        const key = input.model.modelKey;
        checked.push(`${key}/${input.mode.taskKind}`);
        // 真实编译器不会接收缺产物映射的旧卡。以局部自检超时构造可恢复的失败记录。
        if ((round === 0 && failedSibling(key)) || (input.mode.taskKind === "image_edit" &&
            ((round === 0 && !passesInitially(key)) || (round === 1 && key === other)))) {
          return new Promise<never>(() => {});
        }
        return verifyAdapterMode(input);
      },
    }));
    const connect = (provider: ProviderAdapterService) =>
      new ConnectionCertificationService({ http: new HttpProviderConnector(provider) });
    const first = open(0);
    const start = await connect(first).startExistingHttp({
      entryPoint: "manual-ui", idempotencyKey: "partial-start", vendorKey: rootVendorKey,
      models: keys.map((modelKey) => ({ modelKey, kind: "image" as const })),
    });
    if (!start.ok) throw new Error(start.code);
    await first.executeRun(start.run.id);
    const original = first.getRun(start.run.id)!;
    expect(original.stage).toBe("partial");
    for (const key of keys) {
      expect(original.models.find((model) => model.modelKey === key)?.modes).toMatchObject([
        { taskKind: "text_to_image", state: failedSibling(key) ? "failed" : "verified" },
        { taskKind: "image_edit", state: passesInitially(key) ? "verified" : "failed" },
      ]);
    }
    const published = (vendorKey: string, key: string) => {
      const catalog = readCatalog();
      const model = catalog.models.find((row) => row.vendorKey === vendorKey && row.modelKey === key && row.enabled);
      const mapping = catalog.mappings.find((row) => row.vendorKey === vendorKey && row.modelKey === key
        && row.taskKind === "text_to_image" && row.enabled);
      return { model, mapping };
    };
    const key = mixed ? other : targetModelKey;
    const before = published(original.vendorKey, key);
    expect(before.mapping?.create.path).toBe("/original");
    expect(before.mapping?.create.defaultParams).toEqual(scenario === "conflicting default" ? { quality: "low" } : undefined);
    const retry = async (hooks: RetryHooks = {}) => {
      const second = open(1, hooks);
      const pending = await connect(second).retryHttp({ runId: original.id, idempotencyKey: "partial-retry" });
      if (!pending.ok) throw new Error(pending.code);
      await second.executeRun(pending.run.id);
      expect(compiled.slice(keys.length)).toHaveLength(keys.length);
      expect(compiled.slice(keys.length).every((model) => model.taskKinds?.join() === "image_edit")).toBe(true);
      return second.getRun(pending.run.id)!;
    };
    return { before, checked, compiled, connect, file, key, keys, open, original, published, retry };
  }

  it.each(["repaired default", "conflicting default"] as const)(
    "publishes only the checked request after a change in defaults (%s)",
    async (scenario) => {
      const { before, key, original, published, retry } = await partialImageFixture(scenario);
      const child = await retry();
      const edit = readCatalog().mappings.find((row) => row.vendorKey === child.vendorKey &&
        row.modelKey === key && row.taskKind === "image_edit" && row.enabled);
      if (scenario === "conflicting default") {
        expect(child.stage).toBe("failed");
        expect(published(original.vendorKey, key)).toEqual(before);
        expect(edit).toBeUndefined();
        return;
      }
      expect(child.stage).toBe("completed");
      expect(published(child.vendorKey, key).mapping?.create).toEqual(before.mapping?.create);
      expect(edit?.create.defaultParams).toEqual({ quality: "high" });
    },
  );

  it.each(["mixed batch", "shared default"] as const)(
    "keeps the published mode across retry revisions (%s)",
    async (scenario) => {
      const { before, checked, compiled, connect, key, keys, open, original, published, retry } = await partialImageFixture(scenario);
      const child = await retry();
      if (scenario === "shared default") {
        expect(checked).toEqual([`${key}/text_to_image`, `${key}/image_edit`, `${key}/image_edit`]);
        expect(child.stage).toBe("failed");
        expect(child.error).toContain("changed an already published request or capability");
        expect(published(original.vendorKey, key)).toEqual(before);
        expect(published(child.vendorKey, key).mapping).toBeUndefined();
        return;
      }
      expect(child.stage).toBe("partial");
      expect(child.activeRevision).toBeTruthy();
      expect(child.models.find((model) => model.modelKey === key)?.modes).toMatchObject([
        { taskKind: "image_edit", state: "failed" },
      ]);
      expect(published(original.vendorKey, key)).toEqual(before);
      const promotedSibling = published(child.vendorKey, targetModelKey);
      expect(promotedSibling.mapping?.create.path).toBe("/original");
      const third = open(2);
      const again = await connect(third).retryHttp({ runId: child.id, modelKey: key, idempotencyKey: "partial-last" });
      if (!again.ok) throw new Error(again.code);
      expect(third.getRun(again.run.id)?.modeRetry).toEqual({ runId: original.id, modelKeys: [key] });
      await third.executeRun(again.run.id);
      expect(compiled.slice(2 * keys.length)).toMatchObject([{ modelKey: key, taskKinds: ["image_edit"] }]);
      expect(checked.filter((item) => item === `${key}/text_to_image`)).toHaveLength(1);
      expect(third.getRun(again.run.id)).toMatchObject({ stage: "completed", models: [{
        modelKey: key, modes: [{ taskKind: "text_to_image", state: "verified" }, { taskKind: "image_edit", state: "verified" }],
      }] });
      expect(published(again.run.vendorKey, key).mapping?.create).toEqual(before.mapping?.create);
      expect(published(child.vendorKey, targetModelKey)).toEqual(promotedSibling);
    },
  );

  it.each(["disabled", "renamed", "priced during repair", "unchanged"] as const)(
    "checks the existing model behind an entirely failed sibling (%s)",
    async (scenario) => {
      const { compiled, connect, key, keys, open, original, published } = await partialImageFixture("failed sibling");
      const source = { vendorKey: rootVendorKey, modelKey: targetModelKey };
      const current = () => readCatalog().models.find((row) => row.vendorKey === rootVendorKey && row.modelKey === targetModelKey);
      if (scenario === "disabled") upsertRendererCatalogModel({ ...source, enabled: false });
      if (scenario === "renamed") upsertRendererCatalogModel({ ...source, modelAlias: "my-image" });
      const provider = open(2, {
        onCompiled() {
          if (scenario === "priced during repair") {
            upsertRendererCatalogModel({ ...source, pricing: { enabled: true, cost: 73, specCosts: [] } });
          }
        },
      });
      const retry = await connect(provider).retryHttp({
        runId: original.id, idempotencyKey: "mixed-repair",
        ...(scenario === "renamed" ? { modelKey: targetModelKey } : {}),
      });
      if (scenario === "disabled" || scenario === "renamed") {
        expect(retry).toMatchObject({ ok: false, code: "RUN_MODELS_MISSING" });
        expect(compiled).toHaveLength(keys.length);
        expect(current()).toMatchObject(scenario === "disabled" ? { enabled: false } : { modelAlias: "my-image" });
        return;
      }
      if (!retry.ok) throw new Error(retry.code);
      await provider.executeRun(retry.run.id);
      const child = provider.getRun(retry.run.id)!;
      if (scenario === "priced during repair") {
        expect(child.stage).toBe("stale");
        expect(current()).toMatchObject({ enabled: true, pricing: { cost: 73 } });
        expect(published(original.vendorKey, key).mapping?.create.path).toBe("/original");
        expect(published(child.vendorKey, targetModelKey).model).toBeUndefined();
        return;
      }
      expect(child.stage).toBe("completed");
      expect(published(child.vendorKey, key).mapping?.create.path).toBe("/original");
      expect(published(child.vendorKey, targetModelKey).model?.enabled).toBe(true);
    },
  );

  it("retries only the missing edit when a fully published sibling was disabled", async () => {
    const { compiled, checked, connect, key, keys, open, original, published } = await partialImageFixture("passed sibling");
    expect(original.models.find((row) => row.modelKey === targetModelKey)?.modes.map((mode) => mode.state)).toEqual(["verified", "verified"]);
    upsertRendererCatalogModel({ vendorKey: original.vendorKey, modelKey: targetModelKey, enabled: false });
    const disabled = readCatalog().models.find((row) => row.vendorKey === original.vendorKey && row.modelKey === targetModelKey);
    expect(disabled?.enabled).toBe(false);

    const provider = open(2);
    const next = await connect(provider).retryHttp({ runId: original.id, idempotencyKey: "retry-pending-only" });
    if (!next.ok) throw new Error(next.code);
    await provider.executeRun(next.run.id);
    expect.soft(next.run.selectedModelKeys).toEqual([key]);
    expect.soft(compiled.slice(keys.length)).toMatchObject([{ modelKey: key, taskKinds: ["image_edit"] }]);
    expect.soft(checked.slice(keys.length * 2)).toEqual([`${key}/image_edit`]);
    expect(provider.getRun(next.run.id)?.stage).toBe("completed");
    expect(published(next.run.vendorKey, targetModelKey).model).toBeUndefined();
    expect(readCatalog().models.find((row) => row.vendorKey === original.vendorKey && row.modelKey === targetModelKey)).toEqual(disabled);
  });

  it("keeps a saved proxy switched off when the missing edit is published", async () => {
    const proxyUrl = "http://proxy.example.test:3128";
    mutateCatalog((tx) => {
      tx.upsertVendor({ key: rootVendorKey, networkCredentials: { mode: "set", proxyUrl } });
    });
    const { original, retry } = await partialImageFixture();
    upsertModelCatalogVendor({ key: original.vendorKey, network: { proxyEnabled: false } });
    const vendor = (key: string) => readCatalog().vendors.find((row) => row.key === key)!;
    const source = vendor(original.vendorKey);
    expect(source.network?.proxyUrl).toBeTruthy();
    expect(providerProxyUrl(source)).toBeUndefined();

    const child = await retry();
    expect(child.stage).toBe("completed");
    const active = vendor(child.vendorKey);
    expect.soft(providerProxyUrl(active)).toBeUndefined();
    expect(active.network).toEqual(source.network);
  });

  it("keeps a script saved during repair and the parent revision when the draft is identical", async () => {
    const { original, retry, key, file, published } = await partialImageFixture();
    const parentId = original.activeRevision!;
    const parent = new ProviderAdapterStore(file).getRevision(parentId)!;
    expect(parent.verifiedModes).toEqual([{ modelKey: key, taskKind: "text_to_image" }]);
    const script = "return { images: [] }";
    const child = await retry({
      onCompiled() {
        upsertRendererCatalogModel({
          vendorKey: original.vendorKey, modelKey: key, customCall: { modes: { generate: { script } } },
        });
      },
    });
    // 两次声明相同，首轮仅因改图超时而少了一条已通过的用途。回滚子单不能覆盖或删除父单修订。
    expect.soft(new ProviderAdapterStore(file).getRevision(parentId)).toEqual(parent);
    expect.soft(child.stage).toBe("stale");
    expect.soft(published(original.vendorKey, key).model?.customCall?.modes?.generate.script).toBe(script);
    expect(published(child.vendorKey, key).model).toBeUndefined();
  });

  it("preserves the retry source across publication (connection settings)", async () => {
    const { original, retry, key, published } = await partialImageFixture();
    const vendor = (vendorKey: string) => readCatalog().vendors.find((item) => item.key === vendorKey);
    const settings = {
      authScheme: "Token",
      assetIngestion: { strategy: "inline-base64", accepts: ["image"] },
      credentialBinding: { authScheme: "Token" },
    } as const;
    mutateCatalog((tx) => {
      tx.upsertVendor({
        key: original.vendorKey, authScheme: settings.authScheme, assetIngestion: settings.assetIngestion,
        networkCredentials: { mode: "preserve" },
      });
      // 用户确认过新的认证方式。目录的唯一写门同时把现有凭据绑定到新配置。
      tx.upsertApiKey(original.vendorKey, { apiKey: "active-key", enabled: true });
    });
    expect(vendor(original.vendorKey)).toMatchObject(settings);
    const child = await retry();
    expect(child.stage).toBe("completed");
    expect(published(child.vendorKey, key).mapping?.create.path).toBe("/original");
    expect(vendor(child.vendorKey)).toMatchObject({ enabled: true, ...settings });
  });

  it("preserves the retry source across publication (source replaced)", async () => {
    const { original, retry, key, published } = await partialImageFixture();
    const vendor = readCatalog().vendors.find((item) => item.key === original.vendorKey)!;
    let replacement: ReturnType<typeof published> | undefined;
    const child = await retry({
      onCompiled() {
        // 旧任务已经读过 A，等待改图说明期间用户交来了同一连接、同一型号的新卡。
        const card = candidateDraft();
        card.provider.baseUrl = vendor.baseUrlHint!;
        card.assetIngestion = { strategy: "none", sourceUrl: card.sources[0].url };
        const mode = card.models[0].modes[0];
        mode.create.path = "/new-declaration";
        mode.create.response_mapping = { image_url: "data.0.url" };
        registerDeclaredProvider({
          vendorKey: original.vendorKey,
          card: validateProviderAdapterDraft(card, { providerBaseUrl: card.provider.baseUrl, selectedModelKeys: [key] }),
        });
        replacement = published(original.vendorKey, key);
      },
    });
    expect(replacement?.mapping?.create.path).toBe("/new-declaration");
    expect.soft(child.stage).toBe("stale");
    expect.soft(published(original.vendorKey, key)).toEqual(replacement);
    expect(published(child.vendorKey, key).mapping).toBeUndefined();
  });

  it("preserves the retry source across publication (committed replay)", async () => {
    const { original, key, published, retry, open, compiled, checked, file } = await partialImageFixture();
    const child = await retry({
      catalog: {
        ...defaultCatalog,
        promote(input) {
          const result = defaultCatalog.promote(input);
          // 目录已持久化，模拟进程在日志收到回执前退出。
          if (result.status === "committed") throw new AdapterPromotionRecoveryRequiredError([input.run.id]);
          return result;
        },
      },
    });
    const journal = new PromotionJournal(new ProviderAdapterStore(file).integrationCertificationPath("promotion-journal.json"));
    const entry = () => journal.get(`promotion-${child.id}`);
    expect(entry()?.state).toBe("catalog_committing");
    expect(published(original.vendorKey, key).mapping).toBeUndefined();
    expect(published(child.vendorKey, key).mapping?.create.path).toBe("/original");
    const resumed = open(2);
    try {
      resumed.resumeInterrupted();
      expect(resumed.getRun(child.id)).toMatchObject({ stage: "completed", activeRevision: entry()?.proposedRevisionId });
      expect(entry()?.runFinalizedAt).toBeTruthy();
      expect(published(original.vendorKey, key).mapping).toBeUndefined();
      expect(listModelCatalogModels({ vendorKey: child.vendorKey }).find((model) => model.modelKey === key))
        .toMatchObject({ enabled: true, publishedModes: ["text_to_image", "image_edit"] });
      expect(compiled).toHaveLength(2);
      expect(checked).toHaveLength(3);
    } finally {
      resumed.stopWatchdog();
    }
  });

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
