// 生成 profile 请求的构造层（从 runtime 抽出，减负 giant shell + 让 JSON/multipart 两路共用同一份构造）。
// wizard 测试与生产同一份；params 经 taskTemplateParams 归一。TaskRequest 走 type-only 回引（编译期擦除，不成环）。
//
// ── 装配主人：可发送的请求体只在这里产出 ─────────────────────────────────────────────
// `buildProfileHttpRequest` 渲染一次模板，同时给两样东西：`body` / `preview` 是普通的预览（向导、脱敏、门岗读它），
// `sealed` 是**封存的请求体**（`ProfileRequestBody`，数据在 `#payload` 里、实例冻结）。供应商变换只经
// `transformProfileBody(Sync)` 拿私有副本、产出重新封存；JSON 出网只有 `sendProfileJson` 一个口，它只认封存体，
// 裸 Record / 预览 / 展开克隆 / 断言 / 反序列化伪造一律带原因拒。本模块不导出把任意 Record 盖成封存体的函数。
// 谁能 import 发送 / 变换口、谁能直接用 vendorHttp 的原始出网：`eslint.config.mjs` 的 profile-send-owner /
// raw-vendor-send 名单（方向检查 `docs/engineering/direction-checks/2026-11-09-reference-assembly-boundary.md`）。

import { authHeaders, buildTemplateContext, buildHttpRequest, type AuthType, type JsonRecord } from "../ai/requestPipeline";
import { desktopT } from "../desktopStrings";
import { getDesktopTwoLetterLanguage } from "../desktopLocale";
import { requestJson } from "../vendor/vendorHttp";
import { vendorAuthSpec } from "./vendorAuthSpec";
import { endpoint } from "../vendorEndpoint";
import { extractVendorExtraHeaders } from "./catalogStore";
import { prepareHeadlessTaskParams, sendRouteFor, taskTemplateParams, variantFromRequestExtras, type SendRoute } from "./taskParams";
import { projectOutboundPrompt } from "./taskParamsReferences";
import { resolveCustomCallExecution, type ResolvedCustomCallExecution } from "./customCallMode";
import { modelReferenceSelection } from "./modelCatalogListing";
import type { ParameterReferenceSelection } from "./parameterReferenceContract";
import { applyParamMap, assertTranslatedImageSize, needsImageSizePreflight, ratioResToOpenAiSize } from "./paramTranslate";
import { connectionWireModel, noMappingWireModel } from "../shared/modelArchetypes/wireModelIdentity";
import { ASPECT_RATIO_META_KEYS, isAutoOptionValue } from "../shared/aspectRatioValue";
import { OUTPUT_COUNT_KEYS, taskRequestOutputCount } from "../shared/contracts/vendorPricePreview";
import { resolveModelArchetype, type ModelArchetype } from "../shared/modelArchetypes";
import { modeWhenUnrecorded } from "../shared/modelArchetypes/modeParams";
import { GENERIC_REFERENCE_KEYS } from "../shared/modelArchetypes/referenceKeys";
import { findArchetypeMode } from "../shared/videoCapabilities/sampleMode";
import { isComfyuiVendor, type HttpOperation, type Mapping, type Model, type Vendor } from "./types";
import { normalizeComfyuiBaseUrl } from "../comfyui/endpointResolver";
import { firstString, isJsonRecord, trim } from "../jsonUtils";
import { assertNoReferenceResidueBeforeSend } from "../tasks/referenceResidueGuard";
import {
  applyRequestTransform,
  applyRequestTransformSync,
  validateRequestTransform,
  validateRequestTransformSync,
  type RequestTransformContext,
} from "../tasks/requestTransforms";
import type { TaskRequest } from "../runtime";

/** 共享 requestPipeline context 构造。铁律翻译层：渲染 body 前按 op 的 paramMap 把档案中性参数译成该站 wire 字段。
 *  传整条 op（不只 paramMap）：`params.model` 由线上模型名 owner 按「这条 op 声明了什么」决定。 */
export function templateContext(...args: Parameters<typeof prepareTemplateContext>): JsonRecord {
  return prepareTemplateContext(...args).context;
}

function prepareTemplateContext(
  request: TaskRequest,
  model: Model,
  apiKey: string,
  providerMeta: JsonRecord = {},
  operation?: Pick<HttpOperation, "paramMap" | "wireModel">,
) {
  const selected = taskTemplateParams(request, {
    vendorKey: model.vendorKey,
    modelKey: model.modelKey,
    modelAlias: model.modelAlias,
    modelMeta: model.meta,
    operation,
  });
  const context = buildTemplateContext({
    request: request as unknown as JsonRecord,
    params: applyParamMap(operation?.paramMap, selected, request.kind),
    model: model as unknown as JsonRecord,
    // `{{model.modelKey}}` 渲染成连接名（别名优先）——与 owner 的回落值同一个表达式。
    modelKey: connectionWireModel(model),
    apiKey,
    providerMeta,
    uiLanguage: getDesktopTwoLetterLanguage(),
  });
  return { selected, context };
}

/** 拿一个不是本模块封存的东西去发 / 去变换：带原因拒，不出网。 */
export class ProfileRequestProvenanceError extends Error {
  constructor(reason: string) {
    super(`a sendable request body must be sealed by profileHttpRequest: ${reason}`);
    this.name = "ProfileRequestProvenanceError";
  }
}

const SEAL: unique symbol = Symbol("profileHttpRequest.seal");

// 封存与取体只住在类的静态块里、赋给这两个模块私有变量：类上没有公开的 seal，模块也不导出它们。
let sealRendered: (payload: unknown) => ProfileRequestBody;
let payloadOf: (candidate: unknown) => unknown;

/** 封存的请求体：渲染（或受控变换）产出的那一份，私有、实例冻结；发送时取独立副本。 */
export class ProfileRequestBody {
  readonly #payload: unknown;

  private constructor(seal: typeof SEAL, payload: unknown) {
    if (seal !== SEAL) throw new ProfileRequestProvenanceError("the body can only be sealed while rendering the catalog operation");
    this.#payload = structuredClone(payload);
    Object.freeze(this);
  }

  static {
    sealRendered = (payload) => new ProfileRequestBody(SEAL, payload);
    payloadOf = (candidate) => {
      if (!candidate || typeof candidate !== "object" || !(#payload in candidate)) {
        throw new ProfileRequestProvenanceError("got a plain object, a preview, a clone or a deserialized copy instead of a sealed body");
      }
      if (Reflect.ownKeys(candidate).length > 0) throw new ProfileRequestProvenanceError("the sealed body carries fields the renderer did not write");
      return structuredClone(candidate.#payload);
    };
  }
}

/** 封存体的独立副本（Run 的批准哈希、门岗检查、回执用）；改它不影响封存体，也拿它发不出去。 */
export function profileBodySnapshot(body: ProfileRequestBody): unknown {
  return payloadOf(body);
}

export type ProfileTransport = Readonly<{ method: string; url: string; headers: Record<string, string>; query: Record<string, unknown> }>;

/** 受控变换阶段（异步，引擎 A）：变换拿私有副本，产出重新封存。未声明 / 未注册 → 原样（与 applyRequestTransform 同义）。 */
export async function transformProfileBody(
  name: string | undefined,
  body: ProfileRequestBody,
  context: RequestTransformContext,
): Promise<ProfileRequestBody> {
  const payload = payloadOf(body);
  if (!name) return body;
  return sealRendered(await applyRequestTransform(name, payload, context));
}

/** 受控变换阶段（同步，引擎 B 与唯一编译器的同步约价）：默认先跑校验（隔离副本）再变换；异步变换照旧被共享注册表拒。 */
export function transformProfileBodySync(
  name: string | undefined,
  body: ProfileRequestBody,
  context: RequestTransformContext,
  options?: { validate?: boolean },
): ProfileRequestBody {
  const payload = payloadOf(body);
  if (!name) return body;
  if (options?.validate !== false) validateRequestTransformSync(name, payloadOf(body), context);
  return sealRendered(applyRequestTransformSync(name, payload, context));
}

type JsonSendOptions = NonNullable<Parameters<typeof requestJson>[8]>;

/**
 * **发送入口**：profile JSON 出网只经这里。`body` 必须是本模块封存的那一份（没有 body 的轮询传 `undefined`）；
 * 传输层（method / url / headers / query）由调用方按真 key 渲染。伪造的 body 在出网前带原因拒，错误照旧冒泡。
 */
export async function sendProfileJson(
  vendor: Vendor,
  apiKey: string,
  transport: ProfileTransport,
  body: ProfileRequestBody | undefined,
  signal?: AbortSignal,
  options?: JsonSendOptions,
): Promise<unknown> {
  const payload = body === undefined ? undefined : payloadOf(body);
  return requestJson(vendor, apiKey, transport.method, transport.url, transport.headers, transport.query, payload, signal, options);
}

const NO_MAPPING_FALLBACK_TOP_LEVEL_KEYS: ReadonlySet<string> = new Set([
  "model",
  "prompt",
  "size",
  "seed",
  "n",
  "response_format",
  "width",
  "height",
  ...OUTPUT_COUNT_KEYS,
  ...ASPECT_RATIO_META_KEYS,
]);

const PIXEL_SIZE_RE = /^(\d+)\s*[x×*]\s*(\d+)$/i;
const RATIO_TEXT_RE = /^\d+\s*[:：]\s*\d+$/;

/**
 * 这个无 mapping 出图模型在卡上声明了哪些参数键（与渲染层 resolveRenderedControls / parseParameterControl 同口径）：
 * 命中档案取该方式的 mode.params[].key；否则取 meta.parameterControls/parameters 里每项的
 * `key ?? name ?? binding ?? field`（卡上 parameterControlChangePatch 存值与发出去都用这同一个键名）。
 */
function declaredFallbackControlKeys(model: Model, request: TaskRequest): string[] {
  const variant = (every: ModelArchetype) => variantFromRequestExtras(every, request.extras, model.modelKey);
  const archetype = resolveModelArchetype(
    { modelKey: model.modelKey, modelAlias: model.modelAlias, vendorKey: model.vendorKey, meta: model.meta },
    { variant },
  );
  if (archetype) {
    const modeId = extractRequestModeId(request.extras);
    const mode = findArchetypeMode(archetype, modeId) ?? modeWhenUnrecorded(archetype, request.kind, model.vendorKey);
    return mode ? mode.params.map((param) => param.key) : [];
  }
  if (!isJsonRecord(model.meta)) return [];
  const raw = Array.isArray(model.meta.parameterControls)
    ? model.meta.parameterControls
    : Array.isArray(model.meta.parameters)
      ? model.meta.parameters
      : [];
  const keys = raw
    .map((entry) => (isJsonRecord(entry) ? firstString(entry.key, entry.name, entry.binding, entry.field) : ""))
    .filter(Boolean);
  if (isJsonRecord(model.meta.imageOptions)) {
    const opts = model.meta.imageOptions;
    if (Array.isArray(opts.resolutionOptions) && opts.resolutionOptions.length > 0 && !keys.includes("resolution")) {
      keys.push("resolution");
    }
  }
  return [...new Set(keys)];
}

function hasLegacyImageSizeMeta(meta: unknown): boolean {
  if (!isJsonRecord(meta)) return false;
  return Boolean(meta.imageOptions || (Array.isArray(meta.sizes) && meta.sizes.length > 0));
}

function resolveNoMappingFallbackCount(declared: readonly string[], request: TaskRequest): number {
  const key = declared.find((candidate) => (OUTPUT_COUNT_KEYS as readonly string[]).includes(candidate));
  return key ? taskRequestOutputCount(request, { declaredControlKey: key }) : 1;
}

function resolveNoMappingFallbackSize(
  declared: readonly string[],
  model: Model,
  request: TaskRequest,
): { size: string | undefined; consumedResolution: boolean } {
  if (request.width && request.height) return { size: `${request.width}x${request.height}`, consumedResolution: false };
  const aspectKeySet: ReadonlySet<string> = new Set(ASPECT_RATIO_META_KEYS);
  if (!hasLegacyImageSizeMeta(model.meta) && !declared.some((key) => aspectKeySet.has(key))) {
    return { size: undefined, consumedResolution: false };
  }
  const extras = request.extras || {};
  const rawSize = firstString(extras.size);
  const pixelMatch = rawSize.match(PIXEL_SIZE_RE);
  if (pixelMatch) return { size: `${pixelMatch[1]}x${pixelMatch[2]}`, consumedResolution: false };
  const ratioCandidate = firstString(extras.aspect_ratio, extras.aspectRatio, rawSize);
  if (RATIO_TEXT_RE.test(ratioCandidate)) {
    const resolution = firstString(extras.resolution) || undefined;
    const translated = ratioResToOpenAiSize([ratioCandidate.replace("：", ":"), resolution], request.kind);
    return { size: translated, consumedResolution: Boolean(translated && resolution) };
  }
  if (rawSize && !isAutoOptionValue(rawSize)) return { size: rawSize, consumedResolution: false };
  return { size: undefined, consumedResolution: false };
}

function resolveNoMappingFallbackSeed(declared: readonly string[], request: TaskRequest): number | undefined {
  if (typeof request.seed === "number" && Number.isFinite(request.seed)) return request.seed;
  if (!declared.includes("seed")) return undefined;
  const raw = request.extras?.seed;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && raw.trim()) {
    const parsed = Number(raw.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/**
 * 无 mapping 出图兜底的白名单筛选：只取该模型声明过的参数里用户真填了值的项，
 * 排除已升至顶层的字段、参考载体键，以及已随比例折进 size 的 resolution。
 */
function declaredNoMappingFallbackParams(
  declared: readonly string[],
  extras: Record<string, unknown> | undefined,
  options: { consumedResolution: boolean },
): Record<string, unknown> {
  const outbound: Record<string, unknown> = {};
  if (!extras || declared.length === 0) return outbound;
  for (const key of declared) {
    if (NO_MAPPING_FALLBACK_TOP_LEVEL_KEYS.has(key)) continue;
    if (GENERIC_REFERENCE_KEYS.has(key)) continue;
    if (options.consumedResolution && key === "resolution") continue;
    const value = extras[key];
    // 声明了但空着（`quality: ""`）不发：严格的中转会拒。
    if (value !== undefined && value !== "") outbound[key] = value;
  }
  return outbound;
}

/** 构造无 mapping 时的图片兜底请求体（与 NO_MAPPING_FALLBACK_BODY 同源，白名单放行声明参数）。 */
export function buildNoMappingImageFallbackBody(input: { model: Model; request: TaskRequest }): Record<string, unknown> {
  const { model, request } = input;
  const declared = declaredFallbackControlKeys(model, request);
  const { size, consumedResolution } = resolveNoMappingFallbackSize(declared, model, request);
  const seed = resolveNoMappingFallbackSeed(declared, request);
  const n = resolveNoMappingFallbackCount(declared, request);
  const outbound = declaredNoMappingFallbackParams(declared, request.extras, { consumedResolution });
  return {
    ...outbound,
    model: noMappingWireModel(model, request), // 线上模型名只问 owner（wireModelIdentity）
    prompt: request.prompt,
    ...(size !== undefined ? { size } : {}),
    ...(seed !== undefined ? { seed } : {}),
    n,
    response_format: "url",
  };
}

/**
 * 没有 mapping 时的图片兜底提交（旧路，核心键形状由 taskParamsGuard.NO_MAPPING_FALLBACK_BODY 声明并被测试钉死）。
 * 请求体只按白名单带该模型声明过的参数（选定的张数、尺寸与其余声明项），未声明的内部字段结构上绝不外发。
 */
export async function sendNoMappingImageFallback(input: { vendor: Vendor; model: Model; apiKey: string; request: TaskRequest }): Promise<unknown> {
  const { vendor, model, apiKey, request } = input;
  const fallbackExtraHeaders = extractVendorExtraHeaders(vendor);
  const fallbackHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    ...authHeaders(vendorAuthSpec(vendor), apiKey),
    ...(fallbackExtraHeaders || {}),
  };
  return requestJson(vendor, apiKey, "POST", endpoint(vendor, "/v1/images/generations"), fallbackHeaders, {},
    buildNoMappingImageFallbackBody({ model, request }),
    undefined,
    { paidSubmit: true },
  );
}

/** 从 (vendor, model, request, operation) 构造一次 profile HTTP 请求（method/url/headers/query/body + 脱敏 preview），
 *  并把渲染出的 body 封存成 `sealed`（发送只认它；`body` 只是预览，改它不影响发出去的那份）。
 *  extraHeaders（relay/网关自定义鉴权头）透传进 profile 路径（与文本路径同源）。 */
export type BuildProfileHttpRequestInput = {
  vendor: Vendor;
  model: Model;
  apiKey: string;
  request: TaskRequest;
  operation: HttpOperation;
  providerMeta?: JsonRecord;
};

export type BuiltProfileHttpRequest = {
  method: string;
  url: string;
  headers: Record<string, string>;
  query: Record<string, unknown>;
  body: unknown;
  preview: unknown;
  sealed: ProfileRequestBody;
};

export function buildProfileHttpRequest(input: BuildProfileHttpRequestInput): BuiltProfileHttpRequest {
  const extraHeaders = extractVendorExtraHeaders(input.vendor);
  const { selected, context } = prepareTemplateContext(input.request, input.model, input.apiKey, input.providerMeta, input.operation);
  const built = buildHttpRequest({
    baseUrl: isComfyuiVendor(input.vendor)
      ? normalizeComfyuiBaseUrl(String(input.vendor.baseUrlHint || ""))
      : String(input.vendor.baseUrlHint || ""),
    authType: input.vendor.authType as AuthType,
    authHeaderName: input.vendor.authHeader ?? undefined,
    authScheme: input.vendor.authScheme ?? undefined,
    authQueryParam: input.vendor.authQueryParam ?? undefined,
    apiKey: input.apiKey,
    context,
    operation: input.operation,
    ...(extraHeaders ? { extraHeaders } : {}),
  });
  assertTranslatedImageSize(input.vendor.key, built.body, selected);
  return { ...built, sealed: sealRendered(built.body) };
}

function buildChecked(
  input: BuildProfileHttpRequestInput,
  afterBuild?: (built: BuiltProfileHttpRequest) => BuiltProfileHttpRequest,
): BuiltProfileHttpRequest {
  const rendered = buildProfileHttpRequest(input);
  return afterBuild ? afterBuild(rendered) : rendered;
}

export function extractRequestModelKey(extras: Record<string, unknown> | undefined): string {
  return firstString(extras?.modelKey, extras?.modelAlias);
}

export function extractRequestModeId(extras: Record<string, unknown> | undefined): string | undefined {
  const archetype = extras?.archetype;
  const modeId = isJsonRecord(archetype) ? firstString(archetype.modeId) : firstString(extras?.modeId);
  return modeId || undefined;
}

export type PreparedGenerationRequest = Readonly<{
  vendor: Vendor;
  model: Model;
  mapping: Mapping | null;
  modeId: string | undefined;
  customCall: ResolvedCustomCallExecution | null;
  customCallScript: string;
  sendRoute: SendRoute;
  referenceSelection: ParameterReferenceSelection & { readonly taskKind: string };
  request: TaskRequest;
  checkedVideoMode?: ReturnType<typeof prepareHeadlessTaskParams>["checkedVideoMode"];
}>;

/** 唯一请求准备入口：执行与约价共用同一份脚本选路、参考残留拒发、无头默认补齐与出站提示词投影。 */
export function prepareGenerationRequest(input: {
  vendor: Vendor;
  model: Model;
  request: TaskRequest;
  mapping: Mapping | null;
  modeId?: string;
  residueLabel?: string;
}): PreparedGenerationRequest {
  const { vendor, model, mapping } = input;
  const modeId = (input.modeId ?? extractRequestModeId(input.request.extras))?.trim() || undefined;
  const customCall = resolveCustomCallExecution(model, input.request, mapping);
  const customCallScript = customCall?.script || "";
  const sendRoute = sendRouteFor(customCallScript, customCall?.declared);
  const referenceSelection = modelReferenceSelection(
    vendor.key,
    model,
    input.request.kind,
    modeId || customCall?.declared?.id,
  );
  const label = input.residueLabel ?? `${model.modelKey}/${modeId || "-"}`;
  const { extras, checkedVideoMode, maxPromptCharacters } = prepareHeadlessTaskParams(
    assertNoReferenceResidueBeforeSend(input.request.extras, label, input.request.kind),
    referenceSelection,
    mapping?.create?.defaultParams,
    mapping?.create?.body,
    sendRoute,
  );
  const prompt = typeof input.request.prompt === "string"
    ? projectOutboundPrompt(input.request.prompt, extras)
    : input.request.prompt;
  if (maxPromptCharacters && typeof prompt === "string" && Array.from(prompt).length > maxPromptCharacters) {
    throw new Error(desktopT("modeInput.promptLimit", { max: maxPromptCharacters }));
  }
  return {
    vendor,
    model,
    mapping,
    modeId,
    customCall,
    customCallScript,
    sendRoute,
    referenceSelection,
    ...(checkedVideoMode ? { checkedVideoMode } : {}),
    request: { ...input.request, extras, prompt },
  };
}

export type CompiledProfileOperation = Readonly<{
  transport: ProfileTransport;
  body: ProfileRequestBody;
  preview: unknown;
}>;

export function profileTransformContext(
  vendor: Pick<Vendor, "baseUrlHint">,
  request: TaskRequest,
): RequestTransformContext {
  return {
    baseUrl: String(vendor.baseUrlHint || ""),
    promptId: trim(request.extras?.comfyPromptId),
    request,
  };
}

function toTransport(built: BuiltProfileHttpRequest): ProfileTransport {
  return Object.freeze({
    method: built.method,
    url: built.url,
    headers: built.headers,
    query: built.query,
  });
}

/** 唯一异步编译器（引擎 A 出站）：渲染一次模板、过阶段守卫并经封存体跑声明变换。 */
export async function compileProfileOperation(input: BuildProfileHttpRequestInput & {
  afterBuild?: (built: BuiltProfileHttpRequest) => BuiltProfileHttpRequest;
}): Promise<CompiledProfileOperation> {
  const { afterBuild, ...buildInput } = input;
  const built = buildChecked(buildInput, afterBuild);
  const body = await transformProfileBody(
    buildInput.operation.request_transform,
    built.sealed,
    profileTransformContext(buildInput.vendor, buildInput.request),
  );
  return Object.freeze({ transport: toTransport(built), body, preview: built.preview });
}

/** 唯一同步编译器（纯内存约价）：与执行共用同一模板渲染、上下文与封存变换边界（apiKey 固定空串、绝不出网）。 */
export function compileProfileOperationSync(
  input: Omit<BuildProfileHttpRequestInput, "apiKey">,
): CompiledProfileOperation {
  const built = buildChecked({ ...input, apiKey: "" });
  const body = transformProfileBodySync(
    input.operation.request_transform,
    built.sealed,
    profileTransformContext(input.vendor, input.request),
    { validate: input.request.prompt !== "" },
  );
  return Object.freeze({ transport: toTransport(built), body, preview: built.preview });
}

/** Validate the rendered request before local asset localization and spend. */
export async function validateProfileRequestBeforeSpend(input: {
  vendor: Vendor;
  model: Model;
  apiKey: string;
  request: TaskRequest;
  operation: HttpOperation;
}): Promise<void> {
  const transform = input.operation.request_transform;
  if (!transform && (input.operation.process || input.operation.multipart
    || !needsImageSizePreflight(input.vendor.key, connectionWireModel(input.model), input.request.extras))) return;
  const preflight = buildChecked(input);
  if (!transform) return;
  await validateRequestTransform(transform, preflight.body, profileTransformContext(input.vendor, input.request));
}
