import type { ProductionExecutionBinding } from "../productionRun/productionExecutionBinding";
import { classifyUpstreamTaskStatus } from "../shared/taskStatus";
import {
  assertProductionGenerationPayloadHash,
  productionGenerationPayloadHash,
} from "../productionRun/productionGenerationAuthorization";
import type { ExecutionContractV1 } from "./executionContract";
import { assertGenerationProviderCanSubmit } from "./generationProviderCapabilities";

export type ResolvedTaskRequestV1 = {
  moduleId: string;
  providerId: string;
  modelId: string;
  variantId?: string;
  modeId?: string;
  mode: string;
  prompt: string;
  parameters: Record<string, unknown>;
  references: ExecutionContractV1["references"];
  referenceUrls?: Readonly<Record<string, string>>;
  contractHash: string;
  idempotencyKey: string;
  requestFingerprint: string;
  executionBinding: ProductionExecutionBinding;
};

/**
 * Stable, provider-visible request input. Runtime fencing and envelope fields
 * deliberately stay out of this shape so a restart cannot change the payload
 * the user approved.
 */
export type GenerationProviderRequestInputV1 = Omit<
  ResolvedTaskRequestV1,
  "requestFingerprint" | "executionBinding"
>;

export type GenerationProviderCapabilities = {
  submitIdempotency: boolean;
  query: boolean;
  reconcile: boolean;
  cancel: boolean;
  /** Provider-owned extraction of a terminal task into downloadable outputs. */
  materialize?: boolean;
};

export type GenerationProviderOutput = {
  kind: "image" | "video" | "audio" | "model3d";
  url: string;
  contentType?: string;
  fileName?: string;
  providerOutputId?: string;
  /** Optional provider-owned still for video review; it is materialized locally before projection. */
  thumbnailUrl?: string;
  /** 视频附带的尾帧：远端地址待落盘，或已经是项目内地址。 */
  lastFrame?: import("../shared/videoCapabilities/lastFrameSources").TaskLastFrame;
  /** 已经落进项目的产物：落地门写盘时算好的 sha256，记 Run 回执直接用，不再整读文件重算。 */
  contentHash?: string;
};

export type GenerationProviderMaterializationResult = {
  outputs: readonly GenerationProviderOutput[];
  text?: string;
  raw?: unknown;
};

/**
 * 这笔任务当初是用哪个模型 / 哪一档模式交的——**从 Run 的耐久账本里读**（job 的冻结合同），随每一次查询递给供应商。
 *
 * 为什么必须有它（2026-09-25 用户报「Agent 付费卡生成的视频早就出好了，节点一直转圈」）：
 * 同一家供应商的图片与视频任务查询方式不一样（APIMart 的结果路径 image_url / video_url 不同），供应商实现只能靠
 * 「交任务时记在本实例内存里的那张表」找回用哪条查询。而供应商实例是**每次读目录新建**的——
 * 观察窗（5 分钟）到期后的重踢、重开项目、重启 App 拿到的都是新实例，那张表是空的，于是每一次查询都报
 * 「不知道这笔任务是用哪个模型交的」、被吞成「还在跑」。视频在供应商那边早就出好了，Run 永远停在 polling。
 * 供应商实现早就留了「调用方明说」这条路（apimartGenerationProvider.taskTargetFor ①），只是这一层从来没把它递下去。
 * `parameters` 同理：画布传输（canvasTransportProvider）查结果要知道是哪家、哪个项目，它们冻在合同参数里。
 */
export type GenerationProviderTaskContext = Partial<Pick<GenerationProviderRequestInputV1, "modelId" | "mode" | "modeId" | "parameters">> & { acceptance?: import("../productionRun/paidSubmissionReceipt").PaidSubmissionReceipt; rawReceipt?: unknown };

export type GenerationProvider = {
  providerId: string;
  capabilities: GenerationProviderCapabilities;
  capabilitiesForTarget?: (target: { modelId?: string; mode?: string; modeId?: string }) => GenerationProviderCapabilities;
  /**
   * 这个执行器的**每一次**出网都在派发账上留得下痕迹：HTTP 只经 `appFetch`，子进程（CLI）由 `child_process` 诊断通道记账，
   * 其余不经 appFetch 的出网口一个都不走（`electron/offLedgerEgress.structure.test.ts` 逐个登记）。声明了，提交出口才能凭
   * 「这次派发一笔可能写出去的都没有」判定确定没发出（`outboundDispatchEvidence.observeSubmissionHandoffs`）；不声明（测试替身、
   * 别的传输）只认连接层证据。声明错了就是把一笔可能扣过的钱说成没发出，所以只有两台生产执行器写它。
   */
  networkTransport?: "app-fetch";
  buildRequest: (input: GenerationProviderRequestInputV1) => unknown;
  /** `approvedRequestHash` = 批的那一刻记下的报文指纹；出口上还要再核一次的执行器（画布那台）拿它对。 */
  submit: (request: unknown, idempotencyKey: string, approvedRequestHash: string) => Promise<{ providerTaskId: string; raw?: unknown }>;
  query?: (providerTaskId: string, context?: GenerationProviderTaskContext) => Promise<{ status: string; raw?: unknown }>;
  reconcile?: (input: { idempotencyKey: string; providerTaskId?: string }) => Promise<{ disposition: GenerationProviderReconcileDisposition; providerTaskId?: string; raw?: unknown }>;
  /** context = 这笔任务冻结合同里的模型 / 模式 / 参数：取产物要知道「要什么类型」「请求里发过哪些参考地址」（V-1213）。 */
  materialize?: (input: { providerTaskId: string; raw?: unknown; context: GenerationProviderTaskContext }) => Promise<GenerationProviderMaterializationResult>;
  cancel?: (providerTaskId: string, context?: GenerationProviderTaskContext) => Promise<GenerationProviderCancelResult>;
};

/**
 * Optional provider-local submission hook.  The public `submit` contract stays
 * intentionally narrow (it receives only the approved wire payload), while a
 * provider that has endpoint semantics not representable in that payload can
 * also consume the sealed semantic input.  This is a structural/duck-typed
 * extension so existing providers do not need to change their implementation.
 */
type ContextualGenerationProvider = GenerationProvider & {
  submitWithContext?: (
    request: unknown,
    idempotencyKey: string,
    input: GenerationProviderRequestInputV1,
  ) => Promise<{ providerTaskId: string; raw?: unknown }>;
};

export type GenerationProviderTaskState = "queued" | "running" | "succeeded" | "failed" | "cancelled" | "unknown";

export type GenerationProviderQueryResult = {
  state: GenerationProviderTaskState;
  providerStatus: string;
  raw?: unknown;
};

type GenerationProviderReconcileDisposition = "found" | "not_found" | "indeterminate";

export type GenerationProviderReconcileResult = {
  disposition: GenerationProviderReconcileDisposition;
  providerTaskId?: string;
  /** Provider could answer, but did not establish a terminal/known state. */
  status?: string;
  raw?: unknown;
};

type GenerationProviderCancelDisposition = "unsupported" | "requested" | "confirmed" | "already_terminal" | "too_late";

export type GenerationProviderCancelResult = {
  disposition: GenerationProviderCancelDisposition;
  raw?: unknown;
};

export class GenerationProviderCapabilityError extends Error {
  readonly code = "provider_capability_missing" as const;

  constructor(providerId: string, missing: string[]) {
    super(`Provider ${providerId} lacks required recovery capabilities: ${missing.join(", ")}`);
    this.name = "GenerationProviderCapabilityError";
  }
}

export class GenerationRuntimeBindingError extends Error {
  readonly code = "execution_binding_mismatch" as const;

  constructor(message: string) {
    super(message);
    this.name = "GenerationRuntimeBindingError";
  }
}

export class GenerationProviderRequestError extends Error {
  readonly code = "provider_request_unstable" as const;

  constructor(message: string) {
    super(message);
    this.name = "GenerationProviderRequestError";
  }
}

export class GenerationProviderObservationError extends Error {
  readonly code = "provider_observation_unsupported" as const;

  constructor(providerId: string, operation: "query" | "reconcile" | "materialize") {
    super(`Provider ${providerId} does not expose ${operation} for recovery`);
    this.name = "GenerationProviderObservationError";
  }
}

/** 上游状态词 → 任务态：问全仓唯一那张词表（shared/taskStatus，#1213 收口），不在这里另存一份。 */
function normalizeGenerationProviderTaskState(providerStatus: string): GenerationProviderTaskState {
  return classifyUpstreamTaskStatus(providerStatus);
}

export function assertGenerationProviderCapabilities(provider: GenerationProvider): void {
  const missing = (["submitIdempotency", "query", "reconcile", "cancel"] as const)
    .filter((capability) => !provider.capabilities[capability]);
  if (missing.length > 0) throw new GenerationProviderCapabilityError(provider.providerId, missing);
}

export function resolveExecutionContract(contract: ExecutionContractV1, binding: ProductionExecutionBinding): ResolvedTaskRequestV1 {
  if (contract.contractHash !== binding.contractHash) throw new GenerationRuntimeBindingError("Contract hash does not match the sealed execution binding");
  if (contract.providerId !== binding.providerNamespace) throw new GenerationRuntimeBindingError("Provider namespace does not match the sealed execution binding");
  return {
    moduleId: contract.moduleId,
    providerId: contract.providerId,
    modelId: contract.modelId,
    ...(contract.variantId ? { variantId: contract.variantId } : {}),
    ...(contract.modeId ? { modeId: contract.modeId } : {}),
    mode: contract.mode,
    prompt: contract.prompt,
    parameters: structuredClone(contract.parameters),
    references: structuredClone(contract.references),
    contractHash: contract.contractHash,
    idempotencyKey: binding.providerIdempotencyKey,
    requestFingerprint: binding.requestFingerprint,
    executionBinding: structuredClone(binding),
  };
}

function providerInput(request: ResolvedTaskRequestV1): GenerationProviderRequestInputV1 {
  const { requestFingerprint: _requestFingerprint, executionBinding: _executionBinding, ...stable } = request;
  return stable;
}

function stableRequestFor(
  contract: ExecutionContractV1,
  providerIdempotencyKey: string,
): GenerationProviderRequestInputV1 {
  const idempotencyKey = providerIdempotencyKey.trim();
  if (!idempotencyKey) throw new GenerationRuntimeBindingError("Provider idempotency key is required");
  return {
    moduleId: contract.moduleId,
    providerId: contract.providerId,
    modelId: contract.modelId,
    ...(contract.variantId ? { variantId: contract.variantId } : {}),
    ...(contract.modeId ? { modeId: contract.modeId } : {}),
    mode: contract.mode,
    prompt: contract.prompt,
    parameters: structuredClone(contract.parameters),
    references: structuredClone(contract.references),
    contractHash: contract.contractHash,
    idempotencyKey,
  };
}

export function createGenerationRuntimeAdapter(deps: { providers: readonly GenerationProvider[] }) {
  const providers = new Map<string, GenerationProvider>();
  for (const provider of deps.providers) {
    if (providers.has(provider.providerId)) throw new Error(`Duplicate generation provider: ${provider.providerId}`);
    providers.set(provider.providerId, provider);
  }

  function prepareAuthorization(input: {
    contract: ExecutionContractV1;
    providerIdempotencyKey: string;
    referenceUrls?: Readonly<Record<string, string>>;
  }): Readonly<{
    providerRequest: unknown;
    providerRequestHash: string;
  }> {
    const request = { ...stableRequestFor(input.contract, input.providerIdempotencyKey), ...(input.referenceUrls ? { referenceUrls: structuredClone(input.referenceUrls) } : {}) };
    const provider = providers.get(request.providerId);
    if (!provider) throw new GenerationProviderCapabilityError(request.providerId, ["registered_provider"]);
    assertGenerationProviderCanSubmit(provider);
    const first = provider.buildRequest(structuredClone(request));
    const second = provider.buildRequest(structuredClone(request));
    const firstHash = productionGenerationPayloadHash(first);
    if (productionGenerationPayloadHash(second) !== firstHash) {
      throw new GenerationProviderRequestError("Provider buildRequest must be deterministic before approval");
    }
    return Object.freeze({ providerRequest: structuredClone(first), providerRequestHash: firstHash });
  }

  function prepare(input: { contract: ExecutionContractV1; binding: ProductionExecutionBinding }): Readonly<{
    request: ResolvedTaskRequestV1;
    providerRequest: unknown;
    providerRequestHash: string;
  }> {
    const request = resolveExecutionContract(input.contract, input.binding);
    const stableInput = providerInput(request);
    const prepared = prepareAuthorization({
      contract: input.contract,
      providerIdempotencyKey: stableInput.idempotencyKey,
    });
    return Object.freeze({ request, ...prepared });
  }

  async function submit(input: {
    contract: ExecutionContractV1;
    binding: ProductionExecutionBinding;
    expectedProviderRequestHash: string;
    preparedProviderRequest?: unknown;
  }): Promise<{ providerTaskId: string; raw?: unknown; request: ResolvedTaskRequestV1; providerRequestHash: string }> {
    const request = resolveExecutionContract(input.contract, input.binding);
    const provider = providers.get(request.providerId);
    if (!provider) throw new GenerationProviderCapabilityError(request.providerId, ["registered_provider"]);
    assertGenerationProviderCanSubmit(provider);
    const providerRequest = input.preparedProviderRequest === undefined
      ? provider.buildRequest(structuredClone(providerInput(request)))
      : structuredClone(input.preparedProviderRequest);
    assertProductionGenerationPayloadHash(providerRequest, input.expectedProviderRequestHash);
    const contextualProvider = provider as ContextualGenerationProvider;
    const result = contextualProvider.submitWithContext
      ? await contextualProvider.submitWithContext(
        providerRequest,
        request.idempotencyKey,
        structuredClone(providerInput(request)),
      )
      : await provider.submit(providerRequest, request.idempotencyKey, input.expectedProviderRequestHash);
    if (!result.providerTaskId.trim()) throw new Error("Provider returned an empty task id");
    return { ...result, request, providerRequestHash: productionGenerationPayloadHash(providerRequest) };
  }

  async function query(input: { providerId: string; providerTaskId: string; context?: GenerationProviderTaskContext }): Promise<GenerationProviderQueryResult> {
    const providerTaskId = input.providerTaskId.trim();
    if (!providerTaskId) throw new Error("Provider task id is required for query");
    const provider = providers.get(input.providerId);
    if (!provider) throw new GenerationProviderCapabilityError(input.providerId, ["registered_provider"]);
    if (!provider.query || (!provider.capabilities.query && !input.context?.acceptance)) throw new GenerationProviderObservationError(input.providerId, "query");
    const result = await provider.query(providerTaskId, input.context);
    const providerStatus = typeof result.status === "string" ? result.status.trim() : "";
    if (!providerStatus) return { state: "unknown", providerStatus: "unknown", ...(result.raw === undefined ? {} : { raw: result.raw }) };
    return {
      state: normalizeGenerationProviderTaskState(providerStatus),
      providerStatus,
      ...(result.raw === undefined ? {} : { raw: result.raw }),
    };
  }

  async function reconcile(input: { providerId: string; idempotencyKey: string; providerTaskId?: string }): Promise<GenerationProviderReconcileResult> {
    const provider = providers.get(input.providerId);
    if (!provider) throw new GenerationProviderCapabilityError(input.providerId, ["registered_provider"]);
    if (!provider.reconcile || !provider.capabilities.reconcile) throw new GenerationProviderObservationError(input.providerId, "reconcile");
    const existingProviderTaskId = input.providerTaskId?.trim();
    const result = await provider.reconcile({ idempotencyKey: input.idempotencyKey, ...(existingProviderTaskId ? { providerTaskId: existingProviderTaskId } : {}) });
    if (!["found", "not_found", "indeterminate"].includes(result.disposition)) throw new Error("Provider returned an invalid reconciliation disposition");
    const providerTaskId = result.providerTaskId?.trim() || existingProviderTaskId;
    if (result.disposition === "found" && !providerTaskId) throw new Error("Provider reconciliation found a task without returning its id");
    return {
      disposition: result.disposition,
      ...(providerTaskId ? { providerTaskId } : {}),
      ...(result.raw === undefined ? {} : { raw: result.raw }),
    };
  }

  async function cancel(input: { providerId: string; providerTaskId: string; context?: GenerationProviderTaskContext }): Promise<GenerationProviderCancelResult> {
    const providerTaskId = input.providerTaskId.trim();
    if (!providerTaskId) throw new Error("Provider task id is required for cancellation");
    const provider = providers.get(input.providerId);
    if (!provider) throw new GenerationProviderCapabilityError(input.providerId, ["registered_provider"]);
    if (!provider.cancel || !provider.capabilities.cancel) return { disposition: "unsupported" };
    const result = input.context === undefined
      ? await provider.cancel(providerTaskId)
      : await provider.cancel(providerTaskId, input.context);
    if (!["unsupported", "requested", "confirmed", "already_terminal", "too_late"].includes(result.disposition)) {
      throw new Error("Provider returned an invalid cancellation disposition");
    }
    return { disposition: result.disposition, ...(result.raw === undefined ? {} : { raw: result.raw }) };
  }

  // context 必填：取产物不带任务上下文，就分不清「这是产物」还是「这是请求里回显的参考图」（V-1213 复验阻断）。
  async function materialize(input: { providerId: string; providerTaskId: string; raw?: unknown; context: GenerationProviderTaskContext }): Promise<GenerationProviderMaterializationResult> {
    const providerTaskId = input.providerTaskId.trim();
    if (!providerTaskId) throw new Error("Provider task id is required for materialization");
    const provider = providers.get(input.providerId);
    if (!provider) throw new GenerationProviderCapabilityError(input.providerId, ["registered_provider"]);
    if (!provider.materialize || provider.capabilities.materialize !== true) throw new GenerationProviderObservationError(input.providerId, "materialize");
    const result = await provider.materialize({ providerTaskId, raw: input.raw, context: input.context });
    if (!Array.isArray(result.outputs)) throw new Error("Provider materialization returned invalid outputs");
    for (const output of result.outputs) {
      if (!output || !["image", "video", "audio", "model3d"].includes(output.kind) || typeof output.url !== "string" || !output.url.trim()) {
        throw new Error("Provider materialization returned an invalid output");
      }
    }
    return result;
  }

  return { prepareAuthorization, prepare, submit, query, reconcile, cancel, materialize };
}
