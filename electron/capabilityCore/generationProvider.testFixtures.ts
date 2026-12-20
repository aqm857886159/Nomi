import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import { once } from "node:events";
import { createCatalogGenerationProvider as createProvider } from "./apimartGenerationProvider";
import type { CatalogState } from "../catalog/types";
import { APIMART_IMAGE_MODELS } from "../catalog/apimartImages";
import { APIMART_VIDEO_MODELS } from "../catalog/apimartVideos";
import { APIMART_IMAGE_QUERY_OP, APIMART_STATUS_MAPPING, APIMART_VENDOR_SEED } from "../catalog/apimartVendor";
import { spendReferenceKey } from "../shared/contracts/pendingSpendConfirm";

/** 授权时封存的那份 URL 快照，键就是付费卡上那一条参考的身份。 */
export function approvedUrls(entries: ReadonlyArray<readonly [Record<string, unknown>, string]>): Record<string, string> {
  return Object.fromEntries(entries.map(([reference, url]) =>
    [spendReferenceKey(reference as Parameters<typeof spendReferenceKey>[0]), url]));
}

export function catalogFixture(overrides: Partial<CatalogState> = {}): CatalogState {
  const now = "now";
  const models = [
    ...APIMART_IMAGE_MODELS.map((model) => ({
      modelKey: model.modelKey,
      vendorKey: "apimart" as const,
      labelZh: model.labelZh,
      kind: "image" as const,
      enabled: true,
      meta: { archetypeId: model.archetypeId },
      createdAt: now,
      updatedAt: now,
    })),
    ...APIMART_VIDEO_MODELS.map((model) => ({
      modelKey: model.modelKey,
      vendorKey: "apimart" as const,
      labelZh: model.labelZh,
      kind: "video" as const,
      enabled: true,
      meta: { archetypeId: model.archetypeId },
      createdAt: now,
      updatedAt: now,
    })),
  ];
  const mappings = [
    ...APIMART_IMAGE_MODELS.flatMap((model) => model.mappings.map((mapping) => ({
      ...mapping,
      vendorKey: "apimart" as const,
      modelKey: model.modelKey,
      enabled: true,
      query: APIMART_IMAGE_QUERY_OP,
      statusMapping: APIMART_STATUS_MAPPING,
      createdAt: now,
      updatedAt: now,
    }))),
    ...APIMART_VIDEO_MODELS.flatMap((model) => model.mappings.map((mapping) => ({
      ...mapping,
      vendorKey: "apimart" as const,
      modelKey: model.modelKey,
      enabled: true,
      query: APIMART_IMAGE_QUERY_OP,
      statusMapping: APIMART_STATUS_MAPPING,
      createdAt: now,
      updatedAt: now,
    }))),
  ];
  return {
    version: 11,
    vendors: [{
      key: "apimart",
      name: APIMART_VENDOR_SEED.name,
      enabled: true,
      baseUrlHint: APIMART_VENDOR_SEED.baseUrl,
      authType: APIMART_VENDOR_SEED.authType,
      authHeader: APIMART_VENDOR_SEED.authHeader,
      createdAt: "now",
      updatedAt: "now",
    }],
    models,
    mappings,
    apiKeysByVendor: {},
    ...overrides,
  };
}

export function dualModeCatalogFixture(): CatalogState {
  const base = catalogFixture();
  const sharedModels: CatalogState["models"] = [
    { modelKey: "shared-model", vendorKey: "apimart", labelZh: "Shared", kind: "image", enabled: true, meta: { archetypeId: "shared", adapter: { state: "verified", activeRevision: "fixture", modes: [{ taskKind: "text_to_image", state: "verified" }] } }, createdAt: "now", updatedAt: "now" },
    { modelKey: "shared-model", vendorKey: "apimart", labelZh: "Shared", kind: "video", enabled: true, meta: { archetypeId: "shared", adapter: { state: "verified", activeRevision: "fixture", modes: [{ taskKind: "text_to_video", state: "verified" }] } }, createdAt: "now", updatedAt: "now" },
  ];
  const sharedMappings: CatalogState["mappings"] = [
    { id: "shared-image", vendorKey: "apimart", modelKey: "shared-model", taskKind: "text_to_image", name: "Shared image", enabled: true, create: { method: "POST", path: "/v1/images/generations", body: { model: "{{model.modelKey}}", prompt: "{{request.prompt}}" }, response_mapping: { task_id: "data.0.task_id" } }, query: APIMART_IMAGE_QUERY_OP, createdAt: "now", updatedAt: "now" },
    { id: "shared-video", vendorKey: "apimart", modelKey: "shared-model", taskKind: "text_to_video", name: "Shared video", enabled: true, create: { method: "POST", path: "/v1/videos/generations", body: { model: "{{model.modelKey}}", prompt: "{{request.prompt}}" }, response_mapping: { task_id: "data.0.task_id" } }, query: APIMART_IMAGE_QUERY_OP, createdAt: "now", updatedAt: "now" },
  ];
  return { ...base, models: sharedModels, mappings: sharedMappings };
}

/**
 * 一家**用户自己接的**供应商（非内置 direct-key）：`Authorization: Key <k>` 的方案词、
 * 自己的 base、自己的轮询路径。BL-1 的整条判据就是靠它证明「执行器与供应商无关」。
 */
export function acmeCatalog(): CatalogState {
  const base = catalogFixture();
  return {
    ...base,
    vendors: [
      ...base.vendors,
      { key: "acme", name: "Acme", enabled: true, baseUrlHint: "https://acme.example", authType: "bearer", authHeader: "Authorization", authScheme: "Key", createdAt: "now", updatedAt: "now" },
    ],
    models: [
      ...base.models,
      { vendorKey: "acme", modelKey: "acme-image", kind: "image", enabled: true, labelZh: "Acme 图", createdAt: "now", updatedAt: "now" },
    ],
    mappings: [
      ...base.mappings,
      {
        id: "acme-text_to_image", vendorKey: "acme", modelKey: "acme-image", taskKind: "text_to_image",
        name: "Acme 文生图", enabled: true,
        create: { method: "POST", path: "/v2/jobs", body: { model: "{{model.modelKey}}", prompt: "{{request.prompt}}" }, response_mapping: { task_id: "id" } },
        query: { method: "GET", path: "/v2/jobs/{{providerMeta.task_id}}", response_mapping: { status: "status" } },
        createdAt: "now", updatedAt: "now",
      },
    ],
    apiKeysByVendor: { ...base.apiKeysByVendor },
  } as CatalogState;
}

export function createApimartGenerationProvider(options: Omit<Parameters<typeof createProvider>[0], "vendorKey"> & { vendorKey?: string; catalogReader?: () => CatalogState }) {
  return createProvider({ vendorKey: "apimart", catalogReader: () => catalogFixture(), ...options });
}

export function input(overrides: Record<string, unknown> = {}) {
  return {
    moduleId: "generation.single-shot",
    providerId: "apimart",
    modelId: "gpt-image-2",
    mode: "text-to-image",
    prompt: "a red paper crane",
    parameters: { aspectRatio: "1:1", resolution: "1K" },
    references: [],
    contractHash: "a".repeat(64),
    idempotencyKey: "stable-nomi-key",
    requestFingerprint: "b".repeat(64),
    executionBinding: {
      immutableProjectUuid: "project-1",
      projectGeneration: 1,
      runId: "run-1",
      shotId: "shot-1",
      contractHash: "a".repeat(64),
      runtimeTaskId: "runtime-1",
      providerNamespace: "apimart",
      providerIdempotencyKey: "stable-nomi-key",
      requestFingerprint: "b".repeat(64),
      runtimeEnvelopeRef: ".nomi/runs/run-1/runtime.json",
      fencingEpoch: 1,
    },
    ...overrides,
  };
}

export function mixedCatalog(baseUrlHint = "https://fixture.invalid"): CatalogState {
  const common = { createdAt: "now", updatedAt: "now", enabled: true };
  const vendorKey = "fixture";
  const row = { ...common, vendorKey };
  const create = { method: "POST", path: "/jobs", body: { prompt: "{{request.prompt}}" }, response_mapping: { task_id: "id" } };
  const query = { method: "GET", path: "/jobs/{{providerMeta.task_id}}", response_mapping: { status: "status" } };
  return {
    version: 13,
    apiKeysByVendor: {},
    vendors: [{ ...common, key: vendorKey, name: "Fixture", baseUrlHint, authType: "none" }],
    models: [
      { ...row, modelKey: "still", labelZh: "图", kind: "image" },
      { ...row, modelKey: "motion", labelZh: "视频", kind: "video" },
      { ...row, modelKey: "editor", labelZh: "文本", kind: "text" },
    ],
    mappings: [
      { ...row, id: "image", name: "Image", modelKey: "still", taskKind: "text_to_image", create, query },
      { ...row, id: "video", name: "Video", modelKey: "motion", taskKind: "text_to_video", create: { ...create, idempotency: {} }, query,
        abandon: { via: "cancel-operation", cancel: { method: "POST", path: "/jobs/{{providerMeta.id}}/cancel",
          body: { job: "{{providerMeta.query_id}}" }, response_mapping: { status: "job.state" } } } },
      { ...row, id: "text", name: "Text", modelKey: "editor", taskKind: "prompt_refine",
        create: { ...create, response_mapping: { task_id: "id", text: "answer.value" } },
        query: { ...query, response_mapping: { status: "status", output: "payload.summary" } } },
    ],
  };
}

type WireCall = { method?: string; url?: string; headers: IncomingHttpHeaders; body: string };

export async function withHttpLoopback(
  respond: (response: ServerResponse, attempt: number) => void,
  exercise: (origin: string, calls: WireCall[]) => Promise<void>,
) {
  const calls: WireCall[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    calls.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString() });
    respond(response, calls.length);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected a TCP listener");
    await exercise(`http://127.0.0.1:${address.port}`, calls);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
