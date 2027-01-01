/**
 * 对等测试矩阵的夹具（零额度），不进主进程产物（`electron/tsconfig.json` 排除 `parity/`）。
 *
 * 两台发动机都读**同一份真实内置目录**（`ensureBuiltinModelSeeds()` 种下来的 20 家 /
 * 156 个模型 / 248 条 mapping），供应商换成本机捕获器：
 *   · 引擎 A ＝ `electron/runtime.ts:309 runTask`（画布手动生成、分镜行、试跑、legacy MCP 单发）
 *   · 引擎 B ＝ `createGenerationProviderBootstrap()` 造出来的生成 provider
 *              （Agent 付款卡、提交执行计划、`nomi_start_generation`、全自动 / 批量 Run）
 * 出站在 `globalThis.fetch` 这一层捕获——两台都经过它，所以捕获点对两边是同一个。
 */
import type { CatalogState } from "../catalog/types";
import { redactAuthorization, type OutboundRecord } from "./outboundRecord";
import { definiteSendRefusalOf } from "../shared/generationDefiniteSendRefusal";

import { referenceSlotStorage } from "../../src/workbench/generationCanvas/runner/referencePlacementCore";
import type { ArchetypeMode } from "../shared/modelArchetypes";

/** 这个方式非给不可的素材：必填的参考槽；H3 再生成要的是一条成片的任务号。 */
export function requiredCanvasInputs(mode: ArchetypeMode, assetUrl: (slot: number, index: number) => string): Record<string, unknown> {
  const sourceTask = mode.params.some(({ key }) => key === "source_task_id") ? { source_task_id: "task-1" } : {};
  return Object.assign(sourceTask, Object.fromEntries(mode.slots.flatMap((slot, at) => {
    const storage = slot.min > 0 ? referenceSlotStorage(slot) : null;
    if (!storage) return [];
    const urls = Array.from({ length: slot.min }, (_, index) => assetUrl(at, index));
    return [[storage.metaKey, storage.isArray ? urls : urls[0]]];
  })));
}

export type CapturedCall = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
};

export type FetchCapture = {
  calls: CapturedCall[];
  /** 下一次（及之后）出站的应答；默认是一次异步受理（`task_id` + `completed`）。 */
  respondWith(factory: (call: CapturedCall) => { status: number; payload: unknown }): void;
  reset(): void;
  restore(): void;
};

const DEFAULT_RESPONSE = () => ({
  status: 200,
  payload: { code: 200, data: [{ task_id: "parity-task-1", status: "completed" }] },
});

/** 在 `globalThis.fetch` 上装一个记录器。所有出站（两台发动机、四条鉴权路）都从这里过。 */
export function installFetchCapture(): FetchCapture {
  const original = globalThis.fetch;
  const calls: CapturedCall[] = [];
  let responder = DEFAULT_RESPONSE as (call: CapturedCall) => { status: number; payload: unknown };
  const impl = async (input: unknown, init: RequestInit = {}): Promise<Response> => {
    const url = typeof input === "string" ? input : String((input as { url?: string })?.url ?? input);
    let body: unknown = null;
    const raw = init.body;
    if (typeof raw === "string") {
      try { body = JSON.parse(raw); } catch { body = raw; }
    } else if (raw) {
      body = `[${raw.constructor?.name ?? "stream"}]`;
    }
    const headers: Record<string, string> = {};
    const source = init.headers as Record<string, string> | undefined;
    if (source) for (const [key, value] of Object.entries(source)) headers[key.toLowerCase()] = String(value);
    const call: CapturedCall = { url, method: String(init.method || "GET"), headers, body };
    calls.push(call);
    const { status, payload } = responder(call);
    return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
  };
  (globalThis as { fetch: unknown }).fetch = impl;
  return {
    calls,
    respondWith(factory) { responder = factory; },
    reset() { calls.length = 0; responder = DEFAULT_RESPONSE; },
    restore() {
      (globalThis as { fetch: unknown }).fetch = original;
    },
  };
}

/** 真实内置目录 + 给点名的几家填上密钥并启用（新装默认关闭的云端内置家如 dreamina / volcengine_speech 随点名一并启用；safeStorage 必须在测试里可用）。 */
export async function seedParityCatalog(vendorKeys: readonly string[] = ["apimart", "higgsfield"]): Promise<CatalogState> {
  const store = await import("../catalog/catalogStore");
  store.ensureBuiltinModelSeeds();
  const disabledByKey = new Set(
    store.readCatalog().vendors.filter((vendor) => !vendor.enabled && vendor.key !== "antigravity-cli").map((vendor) => vendor.key),
  );
  for (const key of vendorKeys) {
    store.upsertModelCatalogVendorApiKey(key, { apiKey: `sk-parity-${key}` });
    if (disabledByKey.has(key)) store.upsertModelCatalogVendor({ key, enabled: true });
  }
  return store.readCatalog();
}

export type UserRelayModel = { modelKey: string; labelZh: string; kind: "image" | "video" };

/**
 * 用户自建的 OpenAI 兼容中转：与设置里「接入」同一批生产函数落库（register → stage → 内置说明卡 → promote），
 * 不手写 mapping——手写的就不是用户盘上那一份。baseUrl 默认是本机一个没人听的端口：只落库、不出网。
 * 返回落库后的 vendorKey。
 */
export async function seedUserRelayConnection(
  models: readonly UserRelayModel[],
  options: { vendorName?: string; baseUrl?: string } = {},
): Promise<string> {
  const { registerProviderConnection } = await import("../providerAdapter/registration");
  const { defaultCatalog } = await import("../providerAdapter/serviceCatalog");
  const { buildOpenAiCompatibleDraft } = await import("../providerAdapter/builtinOpenAiCompatibleDraft");
  const now = "2026-10-24T00:00:00.000Z";
  const vendorName = options.vendorName ?? "Parity Relay";
  const baseUrl = options.baseUrl ?? "http://127.0.0.1:9";
  const selected = models.map((model) => ({ ...model }));
  const connection = { vendorName, baseUrl, apiKey: "sk-parity-relay", authType: "bearer" as const, providerKind: "openai-compatible" as const, models: selected };
  const { vendorKey } = registerProviderConnection({ rawInput: connection, catalog: defaultCatalog, now: () => now });
  const runId = `run-parity-relay-${vendorKey}`;
  defaultCatalog.stage({ ...connection, vendorKey, runId });
  // 视频协议要显式声明：没有声明就没有通道，这一行进不了清单，格子对中转视频就是空转。
  const mediaProtocols = selected.some((model) => model.kind === "video") ? (["openai-videos-v1"] as const) : undefined;
  const draft = buildOpenAiCompatibleDraft({ baseUrl, authType: "bearer", providerKind: "openai-compatible", models: selected, ...(mediaProtocols ? { mediaProtocols: [...mediaProtocols] } : {}) });
  const verifiedModes = draft.models.flatMap((model) => model.modes.map((mode) => ({ modelKey: model.modelKey, taskKind: mode.taskKind })));
  const result = defaultCatalog.promote({
    run: {
      id: runId, vendorKey, vendorName, connectionFingerprint: `parity-relay-${vendorKey}`, selectedModelKeys: selected.map((model) => model.modelKey),
      stage: "completed", repairAttempt: 0,
      models: draft.models.map((model) => ({
        modelKey: model.modelKey, labelZh: model.labelZh, kind: model.kind,
        modes: model.modes.map((mode) => ({ taskKind: mode.taskKind, state: "verified" as const, attempts: 1 })),
      })),
      sourceUrls: [], createdAt: now, updatedAt: now,
    },
    draft,
    revision: { id: `revision-${runId}`, vendorKey, digest: `parity-relay-${vendorKey}`, draft, verifiedModes, createdAt: now },
    verifiedModes,
  });
  if (result.status !== "committed") throw new Error(`custom relay was not committed (${result.status}): ${vendorKey}`);
  return vendorKey;
}

function recordFromCall(call: CapturedCall | undefined, notes?: Record<string, unknown>): OutboundRecord {
  if (!call) return { failure: { code: "no_outbound_request", message: "no outbound request was made" }, ...(notes ? { notes } : {}) };
  const url = new URL(call.url);
  return {
    request: {
      method: call.method.toUpperCase(),
      origin: url.origin,
      path: url.pathname,
      authorization: redactAuthorization(call.headers),
      contentType: call.headers["content-type"] ?? "(none)",
      body: call.body,
    },
    ...(notes ? { notes } : {}),
  };
}

function failureCode(error: unknown): string {
  const candidate = error as { code?: unknown; name?: unknown; message?: unknown; cause?: { code?: unknown } };
  // 发送前确定拒收（modeInputRefusal 的 mode_input_missing / mode_route_missing）经 Run 路的供应商包装后机读码只在 cause 上：
  // 认确定拒收这一个接口（和 Run 提交门同一个读法），别的样本口径不变。
  const definite = definiteSendRefusalOf(error);
  if (definite) return definite.code;
  if (typeof candidate?.code === "string" && candidate.code.trim()) return candidate.code;
  const message = String(candidate?.message ?? error);
  // 供应商就绪那一步的机读身份（`mcpGenerationTools.ts:638` 的 `configured_provider`）。
  if (/configured_provider/.test(message)) return "configured_provider";
  if (/参数 .* 不符合当前模型的声明|contract_invalid/.test(message)) return "contract_invalid";
  return typeof candidate?.name === "string" && candidate.name ? candidate.name : "error";
}

export type EngineATaskInput = {
  vendorKey: string;
  kind: string;
  prompt: string;
  extras: Record<string, unknown>;
};

/** 引擎 A：`runtime.runTask`（准入带着这一份请求的指纹，和画布单镜 Run 同一种）。 */
export async function driveEngineA(capture: FetchCapture, input: EngineATaskInput): Promise<OutboundRecord> {
  capture.reset();
  const { approvedSend } = await import("../tasks/approvedRunTestUtils");
  const { runTask } = await import("../runtime");
  try {
    await runTask(...approvedSend({
      vendor: input.vendorKey,
      request: { kind: input.kind, prompt: input.prompt, extras: { ...input.extras } },
    }));
  } catch (error) {
    if (!capture.calls.length) return { failure: { code: failureCode(error), message: String((error as Error)?.message ?? error) } };
  }
  return recordFromCall(capture.calls[0]);
}

/**
 * 画布单节点 ↑ 收敛后的那条路（发动机收敛第一刀）：同一份画布请求冻成单镜 Run 的合同 → 画布传输执行器的
 * `buildRequest`（提交出口在批准前算报文哈希用的就是它）→ `submit` → `runtime.runTask(…, admitApprovedRequest(…))`。
 * 与 `canvas-node` 同一个 dispatchProfile：出站报文必须逐字节相同（传输没换，换的只是批准与记账）。
 */
export async function driveEngineCanvasRun(capture: FetchCapture, input: EngineATaskInput): Promise<OutboundRecord> {
  capture.reset();
  const { runTask } = await import("../runtime");
  const { admitApprovedRequest } = await import("../productionRun/runApprovedAdmission");
  const { createCanvasTransportProvider } = await import("../capabilityCore/canvasTransportProvider");
  const { createGenerationRuntimeAdapter } = await import("../capabilityCore/generationRuntimeAdapter");
  const { freezeCanvasExecutionContract } = await import("../capabilityCore/executionContract");
  const provider = createCanvasTransportProvider(input.vendorKey, {
    execute: (payload, options) => runTask(payload, admitApprovedRequest(options.approvedRequestHash)) as never,
    fetchResult: async () => { throw new Error("the parity matrix only compares the submission"); },
  });
  const request = { kind: input.kind, prompt: input.prompt, extras: input.extras };
  const modelId = String(input.extras.modelKey ?? "");
  const contract = freezeCanvasExecutionContract({
    candidateId: "parity-canvas-run", revision: 1, moduleId: "generation.canvas", providerId: provider.providerId,
    modelId, mode: input.kind, prompt: input.prompt, parameters: { vendor: input.vendorKey, request }, references: [],
  });
  const prepared = createGenerationRuntimeAdapter({ providers: [provider] }).prepareAuthorization({ contract, providerIdempotencyKey: "parity-idempotency-key" });
  try {
    await provider.submit(prepared.providerRequest, "parity-idempotency-key", prepared.providerRequestHash);
  } catch (error) {
    if (!capture.calls.length) return { failure: { code: failureCode(error), message: String((error as Error)?.message ?? error) } };
  }
  return recordFromCall(capture.calls[0]);
}

export type EngineBTaskInput = {
  vendorKey: string;
  modelId: string;
  /** 目录任务种类（`text_to_image` / `image_edit` / `image_to_video` …）。 */
  mode: string;
  /**
   * 用户选的那一档**档案模式**（`first` / `firstlast` / `omni` …）。真实宿主由
   * `normalizeVideoCandidate`（`mcpGenerationVideoResolve.ts:240`）写进合同；参考图落哪条
   * wire 通道由它决定，所以夹具必须带得动它，否则测的是一个没有模式的假世界。
   */
  modeId?: string;
  prompt: string;
  parameters: Record<string, unknown>;
  references?: Array<{ assetId: string; contentHash: string; version: number; kind?: "image" | "video" | "audio"; role?: "character" | "first_frame" | "last_frame" | "reference" | "audio" }>;
  /**
   * 已本地化成「供应商够得到的 URL」的参考素材表（key 由 `spendReferenceKey` 派生）。
   * 真实宿主在授权信封那一步就把它准备好了（`prepareProductionGenerationAuthorization.ts:237`），
   * 不给它 = 测一个宿主没接线的假世界，会把「参考图这条路今天走不通」误报成产品分裂。
   */
  referenceUrls?: Readonly<Record<string, string>>;
};

// 只复用同版目录的注册表和候选。裸 submit 靠请求体识别授权，同体不同档案不能共用有状态的 provider。
let parityRuntime: import("../capabilityCore/liveGenerationRuntime").LiveGenerationRuntime | undefined;

export async function driveEngineB(capture: FetchCapture, input: EngineBTaskInput): Promise<OutboundRecord> {
  capture.reset();
  parityRuntime ??= (await import("../capabilityCore/liveGenerationRuntime")).createLiveGenerationRuntime();
  const catalog = parityRuntime.openCall();
  const { registry } = catalog;
  const { createGenerationProviderBootstrap } = await import("../capabilityCore/generationProviderBootstrap");
  const bootstrap = createGenerationProviderBootstrap();
  const provider = bootstrap.providers.find((candidate) => candidate.providerId === input.vendorKey);
  if (!provider) {
    const readiness = bootstrap.readinessByProvider[input.vendorKey];
    return {
      failure: {
        code: readiness?.missingForSubmit?.[0] ?? "configured_provider",
        message: `the host built no generation provider for ${input.vendorKey}`,
      },
      notes: { providersBuilt: bootstrap.providers.map((candidate) => candidate.providerId) },
    };
  }
  const { compileExecutionContract } = await import("../capabilityCore/executionContract");
  let contract;
  try {
    const references = input.references ?? [];
    const { spendReferenceKey } = await import("../shared/contracts/pendingSpendConfirm");
    // 与真实宿主同形：`mcpGenerationTools.ts:334 referenceSourceUrlsFor` 把候选的每一条参考
    // 解析成「本项目素材库里的源 URL」，**与 references 同序**，再交给唯一的那个编译口。
    // 两个真实宿主都接了那个解析器（`mcpStdioServer.ts:334` / `appIntegration.ts:325`）；
    // 夹具不给，就会把「宿主没接线」当成「Run 路投影不出 @image1」报成产品分裂。
    const referenceSourceUrls = references.map((reference) => input.referenceUrls?.[spendReferenceKey(reference)]);
    // 与真实宿主同形：编译前先把候选归一到它在目录里的视频档案——变体、模式（出站 model 由 wireModelIdentity 按它们解出）
    // 都在这一步定（`mcpGenerationTools.ts:330`，候选表 = `deriveUsableVideoModelCandidates`）。
    // 夹具以前跳过这一步，「宿主按哪个变体派」根本没进矩阵：2026-09-26 卡上 Fast、派出去 standard，矩阵一直是绿的。
    const { normalizeVideoCandidate } = await import("../capabilityCore/mcpGenerationVideoResolve");
    const candidate = normalizeVideoCandidate({
      candidateId: "parity-candidate",
      revision: 1,
      moduleId: "generation.single-shot",
      providerId: input.vendorKey,
      modelId: input.modelId,
      mode: input.mode,
      ...(input.modeId ? { modeId: input.modeId } : {}),
      prompt: input.prompt,
      parameters: input.parameters,
      references,
    }, catalog.videoModelCandidates);
    contract = compileExecutionContract(candidate, registry, {
      ...(referenceSourceUrls.length ? { referenceSourceUrls } : {}),
    });
  } catch (error) {
    return { failure: { code: failureCode(error), message: String((error as Error)?.message ?? error) } };
  }
  // `droppedFields` 随 #837 一起删了（它全仓没有生产读者，而「悄悄丢掉」正是对拍要抓的病）：
  // 现在未知键在编译期就被拒，两侧的差异会以 `failure.code` 出现，不再需要一本丢弃账。
  const notes = {
    contractParameters: contract.parameters,
  };
  try {
    // 合同 → provider 输入用宿主同一个投影（运行时适配器的 prepareAuthorization），不在夹具里手抄字段表：
    // 手抄的那份漏过 variantId（宿主 resolveExecutionContract 一直带着它，线上模型名 owner 靠它选变体，2026-10-24）。
    const { createGenerationRuntimeAdapter } = await import("../capabilityCore/generationRuntimeAdapter");
    const { providerRequest, providerRequestHash } = createGenerationRuntimeAdapter({ providers: [provider] }).prepareAuthorization({
      contract,
      providerIdempotencyKey: "parity-idempotency-key",
      ...(input.referenceUrls ? { referenceUrls: input.referenceUrls } : {}),
    });
    await provider.submit(providerRequest, "parity-idempotency-key", providerRequestHash);
  } catch (error) {
    if (!capture.calls.length) return { failure: { code: failureCode(error), message: String((error as Error)?.message ?? error) }, notes };
  }
  return recordFromCall(capture.calls[0], notes);
}
