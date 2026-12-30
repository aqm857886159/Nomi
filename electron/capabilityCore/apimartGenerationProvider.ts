/**
 * 目录驱动的生成执行器 —— **与供应商无关**（2026-09-21 BL-1）。
 *
 * ⚠️ 文件名还叫 `apimartGenerationProvider`，这是历史残留，不是它今天的语义：里面已经
 * 没有任何供应商常量，服务哪一家由 `options.vendorKey` 说了算。**改名是单独一刀**，
 * 因为 5 份既有根因合同的 `doors[].path` 指着这个路径，重指会让门岗把那几份合同当成
 * 「本次改动的合同」重新全量校验（要求它们的回归测试也出现在同一个 diff 里）——
 * 那是一次应该自己被审的机械改名，不该混在这刀行为变更里。
 */
import { createTaskTargetResolver, readCatalogSnapshot, taskKindForMode, type RememberedTask, type Target } from "./generationCatalogTaskTarget";
import { deriveMappingCapabilities } from "../catalog/mappingCapabilities";
import { providerReferenceValueValidator } from "./generationProviderReferenceValue";
import type { GenerationProviderCancelResult, GenerationProvider, GenerationProviderRequestInputV1, GenerationProviderTaskContext } from "./generationRuntimeAdapter";
import { classifyUpstreamTaskStatus } from "../shared/taskStatus";
import { RETRIEVAL_UNAVAILABLE_MESSAGE } from "../shared/nomiErrorCodes";
import { appFetch } from "../appFetch";
import { VendorRequestError } from "../vendor/vendorHttp";
import { requireBoundIdempotencyKey, type BoundIdempotencyKey } from "../shared/generationIdempotencyKey";
import { catalogDirectReceipt, directRefinement, materializeCatalogResult, readMaterializationOutputs, separateCatalogResult } from "./apimartGenerationOutputs";
import { expectedMediaKind, readProviderStatusWord, requestEchoUrls } from "../tasks/taskResultReading";
import { productionGenerationPayloadHash } from "../productionRun/productionGenerationAuthorization";
import { readCatalog } from "../catalog/catalogStore";
import { sameConnection } from "../catalog/executableModel";
import { refusePausedModel } from "../catalog/pausedModelRefusal";
import { builtinVendorScopeMatches, isBuiltinDirectKeyVendor } from "../catalog/builtinVendorSeeds";
import { hasBuiltinCuratedExecution } from "../catalog/seedBuiltins";
import { isCertificationOwnedConnection } from "../catalog/certificationOwnership";
import { billingKindForTaskKind, selectTaskMapping } from "../catalog/types";
import type { BillingModelKind, CatalogState, HttpOperation, Mapping, ProfileKind, Vendor } from "../catalog/types";
import { derivePublishedExecution } from "../shared/modelPublication";
import { assertNoReferencesOutsideSubmit } from "../catalog/referenceStage";
import { buildProfileHttpRequest, compileProfileOperation, profileBodySnapshot, sendProfileJson, transformProfileBodySync, type BuiltProfileHttpRequest, type ProfileRequestBody, type ProfileTransport } from "../catalog/profileHttpRequest";
import { applyHeadlessParamDefaults } from "../catalog/taskParams";
import { imageEditGuardRefusal } from "../catalog/taskParamsGuard";
import { modelReferenceSelection } from "../catalog/modelCatalogListing";
import { resolveCustomCallExecution } from "../catalog/customCallMode";
import { extractVendorExtraHeaders } from "../catalog/catalogStore";
import { isJsonRecord } from "../jsonUtils";
import { taskFailureMessageFromResponse } from "../tasks/responseParsing";
import { checkpointPaidResponse } from "../productionRun/paidSubmissionReceipt";
import { profileAcceptanceIdentity } from "../tasks/responseParsing";
import { randomUUID } from "node:crypto";
import type { TaskRequest } from "../runtime";
import "../catalog/apimartMinimaxH3";
import "../catalog/apimartSeedAudioVoice";
import { productionFixtureBaseOrigin } from "../shared/productionRunE2eFixtureGate";
import {
  assertNoProjectionCredential,
  assertReferenceParameters,
  assertReferencesReachBody,
  normalizeParameters,
  placeRunReferences,
  PROJECTION_CREDENTIAL,
  resolvedReferenceUrls,
  sameJson,
} from "./apimartGenerationProjection";
import { archetypeModeForModel, referenceCombineChannelFor } from "../shared/videoCapabilities/referenceChannels";
import { standardizeExplicitRunReferences } from "../shared/generationLowering/runReferences";
import { bodyReferencedParamKeys } from "../catalog/paramTranslate";
import { spendReferenceKey } from "../shared/contracts/pendingSpendConfirm";
import { ApimartGenerationProviderError as CatalogGenerationProviderError } from "./apimartGenerationErrors";
import { catalogFingerprint, strictBaseUrl, preparedForSelection, findPrepared, type CatalogSelection, type PreparedRequest } from "./apimartGenerationIdentity";


export type CatalogGenerationProviderOptions = {
  /**
   * 这个执行器服务哪一家。**它是参数，不是常量**——此前整份文件写死 `"apimart"`，
   * 于是 `generationProviderBootstrap` 只造得出一个 provider：用户在设置里接好的
   * kie / 火山 / Higgsfield / 本地 ComfyUI / 自建中转，在画布上按生成能跑，
   * 在 Agent 付款卡 / 外部 MCP / 全自动 Run 上一律 `configured_provider`
   * ——「一个用户明明已经配好的供应商，被告知没配」（sweep2 BL-1）。
   */
  vendorKey: string;
  resolveConnection: () => { apiKey: string; baseUrl?: string } | null;
  fetchImpl?: typeof fetch;
  /**
   * Zero-cost Electron fixture seam. The bootstrap validates this as a
   * loopback origin and enables it only under the explicit production
   * fixture flag; the catalog/vendor contract remains canonical.
   */
  fixtureBaseUrlOverride?: string;
  /** Read the current, persisted catalog. A semantic request is never built
   * from a guessed endpoint or an ad-hoc model id; the selected mapping is
   * sealed against this snapshot before approval and checked again at submit. */
  catalogReader?: () => CatalogState;
  /**
   * 装配那一刻的目录快照——**只用来算恢复能力**（这家的 mapping 声明了轮询 op 吗）。
   * 出站永远读 `catalogReader()` 的实时快照；这一份存在只是因为装配方
   * （`generationProviderBootstrap`）手上已经有那份 state，不该逼它再读一次盘。
   */
  initialState?: CatalogState;
};

type JsonRecord = Record<string, unknown>;

/** 一次批准：拿去算哈希的副本、封存体（提交时发的就是它）、目录身份、渲染用的请求。 */
type Approval = { body: JsonRecord; sealed: ProfileRequestBody; prepared: PreparedRequest; request: TaskRequest };

function record(value: unknown, vendorKey: string, label: string): JsonRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CatalogGenerationProviderError(`${vendorKey} ${label} response is invalid`);
  return value as JsonRecord;
}

/**
 * 内置 direct-key 家（APIMart 等）的连接身份是**代码拥有**的策展合同：它的 auth / 端点 /
 * 生命周期由仓库里的种子说了算。这条连接如果归认证适配器管（判据唯一的主人：
 * `catalog/certificationOwnership`），就必须由认证适配器伺候——这个执行器不能悄悄接管它。
 *
 * 非 direct-key 的家（用户自己接的中转、自建网关、ComfyUI…）没有这份策展合同，
 * 它们的 auth / 端点全部来自用户保存的那条连接与 mapping 声明，由
 * `buildProfileHttpRequest` 统一渲染——与画布手动路逐字节同源。
 */
function assertDirectKeyContract(state: CatalogState, vendor: Vendor): void {
  if (!isBuiltinDirectKeyVendor(vendor.key)) return;
  if (isCertificationOwnedConnection(state, vendor.key)) {
    throw new CatalogGenerationProviderError(`${vendor.key} certification-owned connection requires its certified transport`);
  }
  if (!builtinVendorScopeMatches(vendor) || !hasBuiltinCuratedExecution(state, vendor.key)) {
    throw new CatalogGenerationProviderError(`${vendor.key} catalog direct-key contract is unavailable; restore the built-in Settings connection`);
  }
}

/**
 * 这条 mapping 的 create op 能不能发。**判据不再是「路径必须是那两条 APIMart 串之一」**
 * （那条判据对任何别家都必假），而是：它声明了一个非空路径、而且这条路径解析出来的
 * origin 仍然落在用户保存的那个 base 上——防的是「合同被改成把钱发去另一个域名」。
 */
function assertCreateOperation(mapping: Mapping, taskKind: ProfileKind, vendorKey: string): BillingModelKind {
  const path = typeof mapping.create.path === "string" ? mapping.create.path.trim() : "";
  if (!path) throw new CatalogGenerationProviderError(`${vendorKey} catalog mapping ${mapping.id} has no create path`);
  if (mapping.taskKind !== taskKind) {
    throw new CatalogGenerationProviderError(`${vendorKey} catalog mapping ${mapping.id} does not match ${taskKind}`);
  }
  // 七项引擎差异之二/之七（sweep2 §二 表 1）：multipart 上传与 process（antigravity CLI）这两种
  // 传输只有引擎 A 有执行器（`runMultipartProfileOperation` / `executeProcessOperation`）。
  // 铺开到所有供应商的那一刻，声明了它们的 mapping 会被这里当成普通 JSON POST 发出去——
  // **付了钱、发了一个上游读不懂的形状**。所以在选型这一步就 fail closed，而不是发出去再说。
  if (mapping.create.multipart) {
    throw new CatalogGenerationProviderError(`${vendorKey} catalog mapping ${mapping.id} needs a multipart transport this executor cannot send`);
  }
  if (mapping.create.process) {
    throw new CatalogGenerationProviderError(`${vendorKey} catalog mapping ${mapping.id} needs a local process transport this executor cannot run`);
  }
  return billingKindForTaskKind(taskKind);
}

function selectCatalogSelection(
  reader: () => CatalogState,
  vendorKey: string,
  extraHeadersOf: (vendor: Vendor) => Record<string, string> | undefined,
  modelKey: string,
  taskKind: ProfileKind,
  modeId?: string,
): CatalogSelection {
  const state = readCatalogSnapshot(reader, vendorKey);
  const vendor = state.vendors.find((candidate) => candidate.key === vendorKey && candidate.enabled);
  if (!vendor) throw new CatalogGenerationProviderError(`${vendorKey} catalog vendor is unavailable`);
  const model = state.models.find((candidate) => candidate.vendorKey === vendorKey
    && candidate.modelKey === modelKey
    && candidate.enabled
    && candidate.kind === billingKindForTaskKind(taskKind));
  if (!model) throw new CatalogGenerationProviderError(`${vendorKey} catalog model is unavailable: ${modelKey}`);
  const publication = derivePublishedExecution(model, { mappings: state.mappings });
  if (!publication.publishedModes.includes(taskKind)) {
    throw new CatalogGenerationProviderError(`${vendorKey} catalog mapping is unavailable: ${modelKey}/${taskKind}`);
  }
  const mapping = selectTaskMapping(state.mappings, vendorKey, taskKind, model.modelKey, modeId);
  if (!mapping) throw new CatalogGenerationProviderError(`${vendorKey} catalog mapping is unavailable: ${modelKey}/${taskKind}`);
  const endpoint = assertCreateOperation(mapping, taskKind, vendorKey);
  strictBaseUrl(vendor.baseUrlHint, vendorKey);
  // Keep this check after ordinary catalog diagnostics so a missing mapping or
  // malformed endpoint reports its actionable cause rather than a generic
  // ownership error.
  assertDirectKeyContract(state, vendor);
  return { vendor, model, mapping, endpoint, fingerprint: catalogFingerprint({ vendor, model, mapping }, extraHeadersOf(vendor), vendorKey) };
}

/** 渲染用的 TaskRequest —— 与引擎 A 交给 `buildProfileHttpRequest` 的那一份同形。 */
function transportTaskRequest(selection: Pick<CatalogSelection, "mapping">, prompt: string, extras: Record<string, unknown>): TaskRequest {
  return { kind: selection.mapping.taskKind, prompt, extras } as TaskRequest;
}

function projectionRequest(
  input: GenerationProviderRequestInputV1,
  selection: CatalogSelection,
  vendorKey: string,
): { body: JsonRecord; sealed: ProfileRequestBody; request: TaskRequest } {
  if (!input.prompt || !input.prompt.trim()) throw new CatalogGenerationProviderError(`${vendorKey} prompt is required`);
  // 参考图落哪条通道由**用户选的档案模式**回答（与画布同一份声明、同一个降级函数），不由 body 猜；
  // 没有模式可读的，说成标准输入键，交给 applyHeadlessParamDefaults 里同一个降级函数按 body 推出的声明放。
  const createBody = selection.mapping.create.body;
  const { meta, kind, modelKey } = selection.model;
  const modeIdentity = { meta, kind, modelKey, vendorKey, modeId: input.modeId, variantId: input.variantId };
  const combineKey = referenceCombineChannelFor({ ...modeIdentity, createBody })?.key ?? null;
  const isDeliverable = providerReferenceValueValidator(selection.vendor);
  const projected = placeRunReferences(input, createBody, archetypeModeForModel(modeIdentity), combineKey, isDeliverable);
  const placed = normalizeParameters(projected.parameters, selection.mapping, projected.placedReferenceKeys);
  const parameters = standardizeExplicitRunReferences(placed, bodyReferencedParamKeys(createBody));
  const archetypeId = selection.model.meta && typeof selection.model.meta === "object" && !Array.isArray(selection.model.meta)
    ? (selection.model.meta as Record<string, unknown>).archetypeId
    : undefined;
  let defaulted: Record<string, unknown>;
  try {
    // 封进合同的变体随请求交给主人（extras.archetype.variantId，与画布路同口径；没有就不带）。与引擎 A（runtime.ts）、清单、第三闸同一份完整身份：自写能力合同声明的参考上限在这里（出网前）就拒。
    defaulted = applyHeadlessParamDefaults(input.variantId ? { ...parameters, archetype: { variantId: input.variantId } } : parameters, modelReferenceSelection(vendorKey, selection.model, selection.mapping.taskKind, input.modeId),
      selection.mapping.create.defaultParams, selection.mapping.create.body) || {};
  } catch (error) {
    // 拒发的原话（「这个模型最多收 N 张图片参考。」）原样交给调用方，不改写成笼统的「defaults 无效」。
    throw new CatalogGenerationProviderError(error instanceof Error ? error.message : String(error), { cause: error });
  }
  // 发哪个 model 串不在这里决定：把封进合同的档案选择（模式 / 变体）交给参数层，由线上模型名的唯一 owner
  // （wireModelIdentity.resolveWireModel）按这条 mapping 的声明与连接名决定——与画布那条路同一个函数。
  // 以前这里自己用 transportModelId / headless 默认补 model，自建中转于是收到档案里别家的线上名（2026-10-16）。
  const request = transportTaskRequest(selection, input.prompt, {
    ...defaulted,
    modelKey: selection.model.modelKey,
    archetype: {
      ...(typeof archetypeId === "string" && archetypeId ? { id: archetypeId } : {}),
      ...(input.modeId ? { modeId: input.modeId } : {}),
      ...(input.variantId ? { variantId: input.variantId } : {}),
    },
  });
  // 七项引擎差异之三：自定义调用脚本的模型由 `runCustomCallTask` 执行，不是 HTTP mapping。
  if (resolveCustomCallExecution(selection.model, request, selection.mapping)?.script) {
    throw new CatalogGenerationProviderError(`${vendorKey} model ${selection.model.modelKey} runs through a custom call script this executor cannot execute`);
  }
  // 七项引擎差异之四：图生图/图生视频**一张参考都没带**时，引擎 A 在付费前就拒发
  // （`runtime.ts` 的 imageEditGuardRefusal）；引擎 B 此前照发不误 —— 用户意图「拿图改」，
  // 结果静默退化成纯文生，钱照扣、拿回来的东西跟参考图毫无关系。同一把尺子收在这里。
  // 引擎 B 的参考住在合同里（`input.references` + 授权时封存的 URL 表），这把共享尺子读「headless extras 带了哪些参考」——
  // 所以把封存的 URL 按它认得的标准键喂进去，不在这里另写一份判据（那就成了同一个问题的第二个答案）。
  const approvedReferenceUrls = [...new Set([
    ...input.references
      .map((reference) => input.referenceUrls?.[spendReferenceKey(reference)])
      .filter((url): url is string => typeof url === "string" && Boolean(url.trim())),
    // 合同里显式写死的 canonical 参数（付款卡直接给 `image_urls` 的那条路）同样算数。
    ...resolvedReferenceUrls(defaulted, isDeliverable),
  ])];
  const guardError = imageEditGuardRefusal(
    selection.mapping.taskKind,
    { extras: { ...defaulted, ...(approvedReferenceUrls.length ? { referenceImages: approvedReferenceUrls } : {}) } },
    true,
    selection.model.labelZh || selection.model.modelKey,
    selection.mapping.create.body,
  );
  if (guardError) throw new CatalogGenerationProviderError(guardError.message, { cause: guardError });
  let built: ReturnType<typeof buildProfileHttpRequest>;
  try {
    built = buildProfileHttpRequest({
      vendor: selection.vendor,
      model: selection.model,
      // The profile renderer needs a value for auth placeholders. This value
      // is never sent: submit resolves the real key only at the network edge.
      apiKey: PROJECTION_CREDENTIAL,
      request,
      operation: selection.mapping.create,
    });
  } catch {
    throw new CatalogGenerationProviderError(`${vendorKey} catalog mapping cannot render: ${selection.mapping.id}`);
  }
  assertNoProjectionCredential(record(built.body, vendorKey, "catalog request"), vendorKey);
  // 批准的、发出去的是同一份封存体：这里返回的 `body` 只是它的独立副本（拿去算批准哈希、过门岗），
  // `sealed` 留在本进程里，提交时按哈希 + 目录身份取回再发。
  const sealed = applyCatalogRequestTransform(built.sealed, selection, vendorKey, request);
  const transformed = record(profileBodySnapshot(sealed), vendorKey, "transformed catalog request");
  assertNoProjectionCredential(transformed, vendorKey);
  assertReferenceParameters(transformed, isDeliverable);
  assertReferencesReachBody(input, defaulted, transformed, isDeliverable);
  return { body: transformed, sealed, request };
}

function transformRequestContext(input: GenerationProviderRequestInputV1, vendorKey: string): TaskRequest {
  return {
    kind: taskKindForMode(input.mode, vendorKey),
    prompt: input.prompt,
    extras: structuredClone(input.parameters),
  } as TaskRequest;
}

/**
 * Run the catalog's declared request transform at both approval and network
 * boundaries.  `buildRequest` is intentionally synchronous, so the shared
 * registry's sync bridge rejects an async transform instead of accidentally
 * approving a Promise or bypassing a model-specific guard.
 */
function applyCatalogRequestTransform(
  body: ProfileRequestBody,
  selection: CatalogSelection,
  vendorKey: string,
  request?: TaskRequest,
  options: { requireStable?: boolean } = {},
): ProfileRequestBody {
  const name = selection.mapping.create.request_transform;
  if (!name) return body;
  const context = {
    baseUrl: strictBaseUrl(selection.vendor.baseUrlHint, vendorKey),
    request,
  };
  try {
    const transformed = transformProfileBodySync(name, body, context);
    const after = record(profileBodySnapshot(transformed), vendorKey, "transformed catalog request");
    if (options.requireStable && !sameJson(profileBodySnapshot(body), after)) {
      throw new CatalogGenerationProviderError(`${vendorKey} request transform changed the approved payload; rebuild the request`);
    }
    return transformed;
  } catch (error) {
    if (error instanceof CatalogGenerationProviderError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new CatalogGenerationProviderError(`${vendorKey} request transform ${name} rejected: ${message}`);
  }
}

// 这一家自己按报文指纹封存批过的那一份（`preparedByPayloadHash`），所以不另收 `approvedRequestHash`。
export type CatalogProvider = Omit<GenerationProvider, "submit"> & {
  submit: (request: unknown, idempotencyKey: string) => ReturnType<GenerationProvider["submit"]>;
  submitWithContext: (request: unknown, key: string, input: GenerationProviderRequestInputV1) => ReturnType<GenerationProvider["submit"]>;
};

export function createCatalogGenerationProvider(options: CatalogGenerationProviderOptions): CatalogProvider {
  const vendorKey = options.vendorKey.trim();
  if (!vendorKey) throw new CatalogGenerationProviderError("a generation provider needs a vendor key");
  const fetchImpl = options.fetchImpl ?? appFetch;
  const catalogReader = options.catalogReader ?? readCatalog;
  const fixtureBaseUrl = productionFixtureBaseOrigin(options.fixtureBaseUrlOverride, process.env);
  // 出站真正用的那条 base：夹具回环优先，否则用户保存的那条。**渲染与发送共用它**，
  // 于是 path / origin / 鉴权头全部来自同一次 `buildProfileHttpRequest`，与引擎 A 同源。
  const networkVendor = (vendor: Vendor): Vendor =>
    fixtureBaseUrl
      ? {
          ...vendor,
          baseUrlHint: fixtureBaseUrl,
          // The production fixture deliberately routes the saved synthetic key
          // to its loopback server. Keep the credential-origin invariant intact
          // by moving only the fixture copy of the binding; real catalog data is
          // never rewritten and normal users cannot enable this seam.
          ...(vendor.credentialBinding ? { credentialBinding: { ...vendor.credentialBinding, origin: fixtureBaseUrl } } : {}),
        }
      : vendor;
  // A payload hash alone cannot identify a mode; keep catalog identity alongside every prepared
  // hash and require it again at submit. This also makes a restart fail closed
  // instead of guessing an endpoint from model names or body fields.
  const preparedByPayloadHash = new Map<string, PreparedRequest[]>();
  const projectionCache = new Map<string, Approval & { inputHash: string }>();
  const requestByPreparedKey = new Map<string, TaskRequest>();
  /** 批准哈希 + 目录身份 → 封存体。提交只发这里取回的那一份；调用方递回来的 body 只用来对哈希。 */
  const sealedByPrepared = new Map<string, ProfileRequestBody>();
  /** providerTaskId → 它是用哪个模型 / 哪一档模式提交的。轮询要靠它找回那条 mapping 的 query op。 */
  const selectionByTaskId = new Map<string, RememberedTask>();
  const preparedKey = (prepared: PreparedRequest): string => `${prepared.modelKey}|${prepared.mappingId}|${prepared.taskKind}|${prepared.fingerprint}`;
  const sealedKey = (hash: string, prepared: PreparedRequest): string => `${hash}|${preparedKey(prepared)}`;
  /** 批准时的哈希 / 目录身份 / 封存体任何一样不在（重启、换了 body、被淘汰）：一律要求重建，不猜。 */
  const sealMissing = (): CatalogGenerationProviderError =>
    new CatalogGenerationProviderError(`${vendorKey} sealed catalog identity is missing; rebuild the request before submission`);

  const select = (modelKey: string, taskKind: ProfileKind, modeId?: string): CatalogSelection =>
    selectCatalogSelection(catalogReader, vendorKey, extractVendorExtraHeaders, modelKey, taskKind, modeId);

  /**
   * 解一次密钥。**整个出站只解这一次**：渲染（url/headers/query）与发送用的是同一把，
   * 否则 keychain 会被同一次提交问两遍，测试里那条「第一次真网络请求之前不解密」的断言
   * 也就名存实亡了。
   */
  const requireApiKey = (vendor: Vendor): string => {
    let connection: { apiKey: string; baseUrl?: string } | null = null;
    try {
      connection = options.resolveConnection();
    } catch {
      // Credential resolution is deliberately deferred to a real network action.
      // Keep OS/keychain details private while preserving a structured provider error.
    }
    const apiKey = typeof connection?.apiKey === "string" ? connection.apiKey.trim() : "";
    if (!connection || (!apiKey && (isBuiltinDirectKeyVendor(vendorKey) || vendor.authType !== "none"))) throw new CatalogGenerationProviderError(`${vendorKey} connection is disabled, missing, or locked`);
    return apiKey;
  };

  const send = async (
    vendor: Vendor,
    apiKey: string,
    built: ProfileTransport,
    body: ProfileRequestBody | undefined,
    context: string,
    submit: { paidSubmit: false } | { paidSubmit: true; idempotencyKey?: BoundIdempotencyKey; idempotencyDeclaration?: HttpOperation["idempotency"]; retryOnIdempotentFailure?: true; acceptanceOperation: HttpOperation },
  ): Promise<JsonRecord> => {
    try {
      // 方法名大小写由 requestJson 统一归一（与改动前的 toUpperCase 同一结果）。
      const base = { fetchImpl, logicalSuccessCodes: [0, 200] };
      const payload = await sendProfileJson(networkVendor(vendor), apiKey, built, body, undefined, { ...base, ...submit } as Parameters<typeof sendProfileJson>[5]);
      return record(payload, vendorKey, "");
    } catch (error: unknown) {
      if (error instanceof VendorRequestError) {
        throw new CatalogGenerationProviderError(`${vendorKey} ${context} failed: ${error.message}`, {
          cause: error,
          ...(error.providerAnswer ? { providerAnswer: error.providerAnswer } : {}),
        });
      }
      throw error;
    }
  };

  /** 提交与查单共用连接和来源约束。先验证实际地址，再交给目录声明的变换。 */
  const transportFor = (target: Target) => {
    const vendor = networkVendor(target.vendor);
    const origin = new URL(strictBaseUrl(vendor.baseUrlHint, vendorKey)).origin;
    const check = (built: BuiltProfileHttpRequest) => {
      if (new URL(built.url).origin !== origin) {
        throw new CatalogGenerationProviderError(`${vendorKey} catalog mapping ${target.mapping.id} renders an off-origin URL`);
      }
      return built;
    };
    return { vendor, check };
  };

  const taskTargetFor = createTaskTargetResolver({
    vendorKey, catalogReader, networkVendor, select, assertDirectKeyContract, selectionByTaskId,
  });

  const observe = async (
    taskId: string, target: Target, operation: HttpOperation, action: "query" | "result" | "cancel",
    receipt?: GenerationProviderTaskContext["acceptance"],
  ) => {
    const providerMeta: JsonRecord = { task_id: taskId, query_id: taskId, id: taskId };
    // 仅恢复查询声明中与受理号同源的别名。通用 id 可能是另一个号码，未签的 rawReceipt 不是受理凭证。
    const { create } = target.mapping;
    if (action === "query" && create.provider_meta_mapping) {
      for (const [key, source] of Object.entries(create.provider_meta_mapping)) {
        if (key in providerMeta || typeof source !== "string" || source !== create.response_mapping?.task_id) continue;
        if (!Object.values(operation.query ?? {}).includes(`{{providerMeta.${key}}}`)) continue;
        if (receipt?.source !== "catalog" || receipt.remoteTaskId !== taskId ||
          profileAcceptanceIdentity(receipt.rawAcceptance, create, "").providerMeta[key] !== taskId) {
          throw new CatalogGenerationProviderError(RETRIEVAL_UNAVAILABLE_MESSAGE);
        }
        providerMeta[key] = taskId;
      }
    }
    const request = transportTaskRequest(target, "", providerMeta);
    const apiKey = requireApiKey(target.vendor);
    const { vendor, check } = transportFor(target);
    const { transport, body } = await compileProfileOperation({
      vendor, model: target.model, apiKey, request, operation, providerMeta,
      afterBuild: (built) => assertNoReferencesOutsideSubmit(action === "result" ? "result" : "query", check(built)),
    });
    const raw = await send(target.vendor, apiKey, transport, body, `task ${action}`, { paidSubmit: false });
    return { status: readProviderStatusWord(raw, operation.response_mapping ?? null, target.mapping.statusMapping), raw };
  };

  const queryTask = async (providerTaskId: string, context?: GenerationProviderTaskContext) => {
    const taskId = providerTaskId.trim();
    if (!taskId) throw new CatalogGenerationProviderError(`${vendorKey} task id is missing`);
    const receipt = context?.acceptance;
    if (receipt && (receipt.taskId !== taskId || receipt.vendorKey !== vendorKey)) throw sealMissing();
    if (receipt && catalogDirectReceipt(receipt, context?.parameters)) return { status: "succeeded", raw: receipt.rawAcceptance };
    const direct = !receipt && selectionByTaskId.get(taskId)?.directText;
    if (direct) return { status: "succeeded", raw: direct.raw };
    const target = taskTargetFor(taskId, context, "query");
    if (!target) throw new CatalogGenerationProviderError(`${vendorKey} cannot poll task ${taskId} without the model it was submitted with`);
    if (!target.mapping.query) throw new CatalogGenerationProviderError(`${vendorKey} catalog mapping ${target.mapping.id} declares no task query`);
    const result = separateCatalogResult(receipt);
    const before = result ? readCatalogSnapshot(catalogReader, vendorKey) : undefined;
    const polled = await observe(taskId, target, target.mapping.query, "query", receipt);
    if (!result || classifyUpstreamTaskStatus(polled.status) !== "succeeded") return polled;
    // 两跳之间不跨连接、不换单；地址只从回执的声明构造，不跟随状态包里的链接。
    if (profileAcceptanceIdentity(polled.raw, target.mapping.query, taskId).taskId !== taskId ||
      !sameConnection(before, vendorKey, readCatalogSnapshot(catalogReader, vendorKey))) {
      throw new CatalogGenerationProviderError(RETRIEVAL_UNAVAILABLE_MESSAGE);
    }
    const fetched = await observe(taskId, target, result, "result", receipt);
    return classifyUpstreamTaskStatus(fetched.status) === "succeeded" ? { ...polled, raw: fetched.raw } : fetched;
  };

  const cancelTask = async (providerTaskId: string, context?: GenerationProviderTaskContext): Promise<GenerationProviderCancelResult> => {
    const taskId = providerTaskId.trim();
    if (!taskId) throw new CatalogGenerationProviderError(`${vendorKey} task id is missing`);
    const target = taskTargetFor(taskId, context, "cancel");
    if (target?.mapping.abandon?.via !== "cancel-operation") return { disposition: "unsupported" };
    const { status, raw } = await observe(taskId, target, target.mapping.abandon.cancel, "cancel");
    const state = classifyUpstreamTaskStatus(status);
    const disposition = state === "cancelled" ? "confirmed" : state === "succeeded" || state === "failed" ? "already_terminal" : "requested";
    return { disposition, raw };
  };

  const submitForSelection = async (
    providerRequest: unknown,
    selection: CatalogSelection,
    prepared: PreparedRequest,
    idempotencyKey: string,
    requestInput?: GenerationProviderRequestInputV1,
  ) => {
    // 合同封存之后模型才被名单停住的，派发这一刻仍按同一处主人拒发，一个字节都不出去。
    refusePausedModel(selection.vendor.key, selection.model.modelKey);
    const declaration = selection.mapping.create.idempotency;
    let boundIdempotencyKey: BoundIdempotencyKey | undefined;
    if (declaration) {
      try {
        boundIdempotencyKey = requireBoundIdempotencyKey(idempotencyKey || requestInput?.idempotencyKey, `${vendorKey} ${selection.model.modelKey} create`);
      } catch (cause) {
        throw new CatalogGenerationProviderError(cause instanceof Error ? cause.message : String(cause), { cause });
      }
    }
    const preparedBody = record(providerRequest, vendorKey, "submit");
    // 调用方递回来的 body 只用来找回批准时封存的那一份（哈希 + 目录身份），发出去的永远是封存体。
    const approved = sealedByPrepared.get(sealedKey(productionGenerationPayloadHash(preparedBody), prepared));
    if (!approved) throw sealMissing();
    // Re-run the same pure transform immediately before the network request as
    // defense-in-depth.  H3 normalization is idempotent; any deterministic
    // transform that cannot run synchronously is rejected by the shared bridge.
    const sealed = applyCatalogRequestTransform(
      approved,
      selection,
      vendorKey,
      requestInput ? transformRequestContext(requestInput, vendorKey) : undefined,
      { requireStable: true },
    );
    const body = record(profileBodySnapshot(sealed), vendorKey, "submit");
    assertNoProjectionCredential(body, vendorKey);
    assertReferenceParameters(body, providerReferenceValueValidator(selection.vendor));
    const rendered = requestByPreparedKey.get(preparedKey(prepared));
    if (!rendered) throw sealMissing();
    const apiKey = requireApiKey(selection.vendor);
    const { vendor, check } = transportFor(selection);
    const built = check(buildProfileHttpRequest({ vendor, model: selection.model, apiKey, request: rendered, operation: selection.mapping.create }));
    // **发的是封存过的那份 body**（用户批准的就是它），传输层（method/url/headers/query）
    // 才是这一刻按真 key 现渲染的。两者分开，正是「批准的是 A、发出去的是 B」的反面。
    const identity = boundIdempotencyKey ? { idempotencyKey: boundIdempotencyKey } : {};
    const payload = await send(selection.vendor, apiKey, built, sealed, `${selection.endpoint} submission`, {
      paidSubmit: true,
      acceptanceOperation: selection.mapping.create,
      ...(boundIdempotencyKey ? { idempotencyKey: boundIdempotencyKey, idempotencyDeclaration: declaration, retryOnIdempotentFailure: true as const } : {}),
    });
    const createMapping = isJsonRecord(selection.mapping.create.response_mapping) ? selection.mapping.create.response_mapping : null;
    const remote = profileAcceptanceIdentity(payload, selection.mapping.create, "").taskId;
    const textTask = prepared.taskKind === "prompt_refine";
    const directText = textTask ? directRefinement(payload, selection.mapping) : undefined;
    if (!remote && (textTask ? !directText : !readMaterializationOutputs(payload, { responseMapping: createMapping, statusMapping: selection.mapping.statusMapping },
      expectedMediaKind(selection.endpoint), requestEchoUrls(body)).length)) {
      const failure = taskFailureMessageFromResponse(payload, createMapping);
      throw new CatalogGenerationProviderError(`${vendorKey} submission did not return a task id${failure ? `: ${failure}` : ""}`);
    }
    const taskId = remote || randomUUID();
    checkpointPaidResponse({ ...identity, vendor: networkVendor(selection.vendor), model: selection.model, mapping: selection.mapping, modeId: prepared.modeId ?? requestInput?.mode,
      source: "catalog", taskId, remoteTaskId: remote || null, rawAcceptance: payload });
    selectionByTaskId.set(taskId.trim(), { ...identity, directText, fingerprint: prepared.fingerprint, modeId: prepared.modeId, modelKey: prepared.modelKey, taskKind: prepared.taskKind, echoUrls: requestEchoUrls(body) });
    while (selectionByTaskId.size > 512) {
      const oldest = selectionByTaskId.keys().next().value;
      if (typeof oldest !== "string") break;
      selectionByTaskId.delete(oldest);
    }
    return { providerTaskId: taskId.trim(), raw: payload };
  };

  const rememberPrepared = ({ body, sealed, prepared, request }: Approval): void => {
    const hash = productionGenerationPayloadHash(body);
    const entries = preparedByPayloadHash.get(hash) ?? [];
    if (!entries.some((entry) => sameJson(entry, prepared))) entries.push(prepared);
    preparedByPayloadHash.set(hash, entries);
    requestByPreparedKey.set(preparedKey(prepared), request);
    sealedByPrepared.delete(sealedKey(hash, prepared));
    sealedByPrepared.set(sealedKey(hash, prepared), sealed);
    // Keep the in-memory seal bounded; durable ProductionRun callers must
    // rebuild with a fresh catalog identity after a process restart.
    while (preparedByPayloadHash.size > 256) {
      const oldest = preparedByPayloadHash.keys().next().value;
      if (typeof oldest !== "string") break;
      preparedByPayloadHash.delete(oldest);
    }
    while (requestByPreparedKey.size > 256) {
      const oldest = requestByPreparedKey.keys().next().value;
      if (typeof oldest !== "string") break;
      requestByPreparedKey.delete(oldest);
    }
    while (sealedByPrepared.size > 256) {
      const oldest = sealedByPrepared.keys().next().value;
      if (typeof oldest !== "string") break;
      sealedByPrepared.delete(oldest);
    }
  };

  const inputCacheKey = (input: GenerationProviderRequestInputV1): { key: string; hash: string } => {
    let hash: string;
    try {
      hash = productionGenerationPayloadHash(input);
    } catch {
      throw new CatalogGenerationProviderError(`${vendorKey} generation input is not serializable`);
    }
    return { key: `${input.contractHash}:${input.idempotencyKey}:${hash}`, hash };
  };

  const capabilities = (() => {
    try {
      const state = options.initialState ?? readCatalogSnapshot(catalogReader, vendorKey);
      return deriveMappingCapabilities(state.mappings.filter(mapping => mapping.vendorKey === vendorKey), { materialize: true });
    } catch {
      return deriveMappingCapabilities([], { materialize: true });
    }
  })();

  const provider: CatalogProvider = {
    providerId: vendorKey,
    capabilities,
    capabilitiesForTarget(target) {
      try {
        const selected = select(target.modelId?.trim() ?? "", taskKindForMode(target.mode, vendorKey), target.modeId);
        return deriveMappingCapabilities([selected.mapping], { materialize: true });
      } catch {
        return deriveMappingCapabilities([], { materialize: true });
      }
    },
    ...(capabilities.cancel ? { cancel: cancelTask } : {}),
    // 出站只有 `send` 一处，走的是 fetchImpl；只有它就是 appFetch 时才声明（注入了别的 fetch 的测试装配不声明）。
    ...(fetchImpl === appFetch ? { networkTransport: "app-fetch" as const } : {}),
    buildRequest(input) {
      if (input.providerId !== vendorKey) throw new CatalogGenerationProviderError(`${vendorKey} provider identity does not match the request`);
      const selection = select(input.modelId, taskKindForMode(input.mode, vendorKey), input.modeId);
      const { key, hash } = inputCacheKey(input);
      const cached = projectionCache.get(key);
      if (cached && cached.inputHash === hash && cached.prepared.fingerprint === selection.fingerprint) {
        rememberPrepared(cached);
        return structuredClone(cached.body);
      }
      const { body, sealed, request } = projectionRequest(input, selection, vendorKey);
      const prepared = preparedForSelection(selection);
      projectionCache.set(key, { inputHash: hash, body: structuredClone(body), sealed, prepared, request });
      while (projectionCache.size > 128) {
        const oldest = projectionCache.keys().next().value;
        if (typeof oldest !== "string") break;
        projectionCache.delete(oldest);
      }
      rememberPrepared({ body, sealed, prepared, request });
      return body;
    },
    async submit(providerRequest, idempotencyKey) {
      const body = record(providerRequest, vendorKey, "submit");
      const entries = preparedByPayloadHash.get(productionGenerationPayloadHash(body));
      if (!entries || entries.length !== 1) throw sealMissing();
      const prepared = entries[0];
      const selection = select(prepared.modelKey, prepared.taskKind, prepared.modeId);
      if (!findPrepared(entries, selection)) {
        throw new CatalogGenerationProviderError(`${vendorKey} catalog changed after authorization; rebuild the request`);
      }
      return submitForSelection(body, selection, prepared, idempotencyKey);
    },
    async submitWithContext(providerRequest, idempotencyKey, input) {
      const body = record(providerRequest, vendorKey, "submit");
      const entries = preparedByPayloadHash.get(productionGenerationPayloadHash(body));
      if (!entries || entries.length === 0) throw sealMissing();
      if (input.providerId !== vendorKey) throw new CatalogGenerationProviderError(`${vendorKey} provider identity does not match the request`);
      const selection = select(input.modelId, taskKindForMode(input.mode, vendorKey), input.modeId);
      const prepared = findPrepared(entries, selection);
      if (!prepared) {
        throw new CatalogGenerationProviderError(`${vendorKey} catalog changed or request identity does not match authorization`);
      }
      return submitForSelection(body, selection, prepared, idempotencyKey, input);
    },
    query: queryTask,
    async materialize(input) {
      const id = input.providerTaskId.trim();
      return materializeCatalogResult(input, selectionByTaskId.get(id), () => taskTargetFor(id, input.context, "query")?.mapping, vendorKey);
    },
    async reconcile(input) {
      if (!input.providerTaskId?.trim()) return { disposition: "indeterminate" };
      const result = await queryTask(input.providerTaskId);
      // A successful HTTP response with an unrecognised/missing task status is
      // not proof that the paid operation exists. Keep it in manual
      // reconciliation (indeterminate): callers must not materialize outputs or
      // resubmit from an ambiguous provider receipt. A recognised status proves
      // the task exists → found.
      // 认不认得这个状态：问全仓唯一那张词表（shared/taskStatus，#1213），不再自带一份。
      return classifyUpstreamTaskStatus(result.status) !== "unknown"
        ? { disposition: "found", providerTaskId: input.providerTaskId, raw: result.raw }
        : { disposition: "indeterminate", providerTaskId: input.providerTaskId, raw: result.raw };
    },
  };
  return provider;
}
