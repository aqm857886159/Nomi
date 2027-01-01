import { checkpointPaidResponse, checkpointProfileCreate } from "./productionRun/paidSubmissionReceipt";
import { profileMediaResponseHandler, profileMediaTaskResult, profileResponseReceipt } from "./capabilityCore/generationOutputMaterializer";
import crypto from "node:crypto";
import { assertLocalAssetTransportReady } from "./catalog/assetLocalization";
import { assertFollowUpReferenceFreeBeforeSpend, assertNoReferencesOutsideSubmit, stageSubmitsReferences } from "./catalog/referenceStage";
import { assetIngestionResolver, assetLocalizationOptions } from "./catalog/assetTransportRuntime";
import { readNomiLocalAsset } from "./assets/localAssetFile";
import { writeGeneratedAsset, writeGeneratedDeterministicAsset } from "./assets/projectAssetStore";
import { requireBoundIdempotencyKey, type BoundIdempotencyKey } from "./shared/generationIdempotencyKey";
import { requestMultipart, vendorResponseLimitForKind } from "./vendor/vendorHttp";
import { runMultipartProfileOperation } from "./catalog/multipartOperation";
import { templateContext, buildProfileHttpRequest, compileProfileOperation, extractRequestModeId, extractRequestModelKey, prepareGenerationRequest, sendNoMappingImageFallback, sendProfileJson, validateProfileRequestBeforeSpend } from "./catalog/profileHttpRequest";
import { chatImageFallbackOperation } from "./catalog/imageRouteFallback";
import { buildNormalizedRecipe, buildTaskProvenance } from "./vendor/provenance";
import { readApimartRequestLogSettlement, type ProviderCostActual } from "./vendor/cost";
import { traceVendorCompleted, traceVendorRequested } from "./events/vendorCallTrace";
import { localizeTaskAsset, localizeTaskAssets } from "./assets/localizeTaskAsset";
export { localizeTaskAsset };
import { landTaskLastFrame } from "./assets/landTaskLastFrame";
import { extractTaskId as extractTaskIdShared } from "./ai/requestPipeline";
import { assertCanonicalAntigravityOperation, executeProcessOperation, prepareAntigravityCreateOperation } from "./catalog/processOperation"; import type { AntigravityProcessStage } from "./catalog/antigravityCatalog";
import { executeTextTask } from "./textTaskRunner";
import { runAudioTask } from "./audioTaskRunner";
import { trim, type JsonRecord } from "./jsonUtils";
import { taskFailureMessageFromResponse } from "./tasks/responseParsing"; import { expectedMediaKind, readTaskCostActual, readTaskLastFrame, readTaskResponse, requestEchoUrls } from "./tasks/taskResultReading";
import { layersForLandedResult } from "./tasks/taskLayerReading";
import { taskCache } from "./tasks/taskCache";
import { tagNomiError } from "./shared/nomiErrorCodes";
import { PreSendError } from "./shared/generationDefiniteSendRefusal";
import { isTerminalTaskStatus, type TaskStatus } from "./shared/contracts/taskStatus";
export { taskCache, hasInFlightTasks } from "./tasks/taskCache";
import { markTaskAdmitted } from "./tasks/taskAdmission";
import { readCachedTaskResult, recipeFingerprint, rememberTaskResult } from "./vendor/fingerprintCache";
export { createProject, deleteProject, listProjects, readProject, resolveProjectRelativePath, saveProject } from "./projects/repository";
export { copyAssetFile, copyProjectAsset, listProjectAssets, moveAssetFile, writeAsset, writeGeneratedAsset } from "./assets/projectAssetStore";
export { importRemoteAsset } from "./assets/projectAssetRemoteImport";
// localizedTaskAssetFileName 已抽到 ./assets/localizedAsset（规则 9/12 减负 giant shell）；re-export 保持既有 import（含 runtime.assets.test）不变。
export { localizedTaskAssetFileName } from "./assets/localizedAsset";
/**
 * 生产执行时**正在发哪一条 op**：create / query / result。
 *
 * 这与「接入自检失败在哪一段」是两件事，只是恰好都叫 stage。此前它是从
 * `AdapterModeResult["stage"]` 里 Extract 出 "result" 拼出来的——那条耦合让「改认证流程」
 * 顺手就能改坏「生产发哪条 op」。2026-09-11 删付费验证时它立刻炸了，所以在这里各自定义（P1）。
 */
export type ProfileOperationStage = AntigravityProcessStage | "result";
// 任务执行复用 catalog 状态（readCatalog）；
// catalogStore 反向复用本文件任务引擎 → 运行期循环引用（CommonJS 安全）。
import { readCatalog, type CatalogView } from "./catalog/catalogStore";
import { withFixtureVendorBase } from "./catalog/userVendorBase";
import { unlocalizedTaskAsset } from "./tasks/unlocalizedTaskAsset";
import type { BillingModelKind, HttpOperation, Mapping, Model, ProfileKind, Vendor } from "./catalog/types";
import { billingKindForTaskKind, selectTaskMapping } from "./catalog/types";
import { dispatchedCreateBody } from "./catalog/taskParams";
import { imageEditGuardRefusal } from "./catalog/taskParamsGuard";
import { modelModeBodies } from "./catalog/modelCatalogListing";
import { localizeTaskReferences, runCustomCallTask } from "./catalog/customCallDispatch";
import { certifyTaskOutputAndSettleComfyCandidate, materializeCertifiedComfyAssets, resolveComfyCandidateExecution } from "./catalog/comfyuiCandidateLifecycle";
import { assertApprovedPayload, type TaskAdmission } from "./productionRun/runApprovedAdmission";
import { desktopT } from "./i18n";
import { resultOnlyLandsAsProjectFile, usesSynchronousAudioRunner } from "./tasks/projectFileResult";
export type {
  AiSdkProviderKind,
  BillingModelKind,
  CatalogState,
  CatalogVersion,
  HttpOperation,
  Mapping,
  Model,
  ProfileKind,
  Vendor,
} from "./catalog/types";
// ── 巨壳拆分：子模块再导出，main.ts/测试仍从 "./runtime" 消费这些符号（API 不破） ──
export {
  startExportJob,
  getExportJobStatus,
  listExportJobs,
  cancelExportJob,
  waitForExportJob,
  subscribeExportJobEvents,
  showExportInFolder,
} from "./export/exportJobs";
export {
  ensureBuiltinModelSeeds,
  normalizeProviderKind,
  listModelCatalogVendors,
  listModelCatalogModels,
  listModelCatalogMappings,
  resolveOnboardingAgentFromCatalog,
  getModelCatalogHealth,
  upsertModelCatalogVendor,
  deleteModelCatalogVendor,
  upsertModelCatalogVendorApiKey,
  clearModelCatalogVendorApiKey,
  upsertModelCatalogModel,
  deleteModelCatalogModel,
  exportModelCatalogPackage,
  importModelCatalogPackage,
  extractVendorExtraHeaders,
} from "./catalog/catalogStore";
export {
  commitOnboardedModelToCatalog,
} from "./catalog/catalogCommit";
// 请求与工作缓存两份形状住在 ./taskTypes（R9：runtime.ts 是编排层）；re-export 保住既有 import 面。
export type { CachedTask, TaskRequest } from "./taskTypes";
import { observeGenerationSubmit } from "./tasks/generationSettlement";
import type { CachedTask, TaskRequest, TaskResultAsset } from "./taskTypes";
export type TaskResult = import("./tasks/taskResultReading").TaskTelemetryFields & {
  id: string;
  idempotencyKey?: string;
  kind: ProfileKind;
  status: TaskStatus;
  assets: TaskResultAsset[];
  raw: unknown;
  /**
   * 这一笔是一组图层（图层分离）：与 assets 按下标平行，assets[i] 就是第 i 层的图。只由 tasks/taskLayerReading 按线缆声明读出；
   * 没有 = 普通产物。
   */
  layers?: import("./tasks/taskLayerReading").TaskResultLayer[];
  /**
   * 文本任务的收尾原因（AI SDK 的 `finishReason`：`stop` / `length` / `content-filter`…）。
   * **截断这一类问题在下游只能靠它自证**——没有它，「模型答不出来」和「我们自己把它截断了」长得一模一样。
   */
  finishReason?: string;
  /** failed 时的上游真实原因（tasks/responseParsing.taskFailureMessageFromResponse 取；渲染层只读这一处）。 */
  error?: string;
  /**
   * E11: Complete provenance for reproducibility. Populated on successful
   * generation. Renderer copies this into GenerationNodeResult.provenance.
   */
  provenance?: {
    provider?: string;
    modelKey?: string;
    prompt?: string;
    negativePrompt?: string;
    seed?: number;
    params?: Record<string, unknown>;
    vendorRequestId?: string;
    cost?: { amount: number; currency: "credits" | "usd"; unit: "actual" | "estimate" };
    timestamp: number;
  };
};
// TTL(1h) + LRU(200) 上限，防异步任务条目无界驻留（P0-7）。不再缓存明文 apiKey。

/** 受理一个异步任务：写工作缓存 + 记账本（单一入口，所有 admit 点同源，防漏记）。 */
export function admitTask(id: string, entry: CachedTask): void {
  taskCache.set(id, entry);
  markTaskAdmitted(id);
}

// 可执行模型解析下沉到 catalog/executableModel（R12 净减）；re-export 保住 textTaskRunner/taskResultQuery 既有 import 面。
export { findExecutableModel, findExecutableModelForTask } from "./catalog/executableModel";
import { confirmNewModelConnection } from "./catalog/catalogConnectionRefresh";
import { catalogAfterWait, checkDispatchConnection, findExecutableModel } from "./catalog/executableModel";

// billingKindForTaskKind 下沉到 catalog/types（R12 净减）；re-export 保住既有消费方 import 面。
export { billingKindForTaskKind } from "./catalog/types";

export function findTaskMapping(vendorKey: string, taskKind: ProfileKind, modelKey?: string, modeId?: string, catalog?: CatalogView): Mapping | null {
  // 按 (vendor, taskKind, modelKey) 选——同 vendor 下两模型共用一个 taskKind 但请求形状不同时（如 HappyHorse 与 Kling 都 text_to_video），靠 modelKey 精确路由，不再「第一个赢、另一个套错模板」。
  return selectTaskMapping((catalog ?? readCatalog("shared")).mappings, vendorKey, taskKind, modelKey, modeId);
}

export { buildProfileHttpRequest };
export async function executeProfileOperation(input: {
  vendor: Vendor;
  model: Model;
  apiKey: string;
  request: TaskRequest;
  operation: HttpOperation;
  idempotencyKey?: BoundIdempotencyKey;
  providerMeta?: JsonRecord;
  localAssetReader?: import("./catalog/assetLocalization").LocalAssetReader; signal?: AbortSignal; stage: ProfileOperationStage; antigravityPreflight?: import("./ai/antigravityTask").PreparedAntigravityTask;
  beforeSend?: () => void | Promise<void>;
  beforeDispatch?: () => void;
}, catalog?: CatalogView): Promise<{ response: unknown; request: unknown }> {
  const declaration = input.stage === "create" ? input.operation.idempotency : undefined;
  const retry = declaration ? {
    idempotencyKey: requireBoundIdempotencyKey(input.idempotencyKey ?? input.request.extras?.idempotencyKey, `${input.vendor.key} ${input.model.modelKey} create`),
    idempotencyDeclaration: declaration,
    retryOnIdempotentFailure: true as const,
  } : undefined;
  const process = input.operation.process;
  if (process && input.stage === "result") throw new Error("ANTIGRAVITY_INVALID_CONFIG");
  if (process?.parser === "antigravity-cli-image") {
    assertCanonicalAntigravityOperation({ vendorKey: input.vendor.key, modelKey: input.model.modelKey,
      taskKind: input.request.kind, stage: input.stage as AntigravityProcessStage, operation: input.operation });
  }
  const beforeDispatch = input.stage === "create"
    ? input.beforeDispatch ?? await confirmNewModelConnection(input.vendor, input.model, input.apiKey)
    : undefined;
  input = { ...input, vendor: withFixtureVendorBase(input.vendor), beforeDispatch };
  const mediaResponseHandler = profileMediaResponseHandler(input);
  // Process and multipart declarations are handled by their shared executors.
  if (process) {
    const context = templateContext(
      input.request,
      input.model,
      input.apiKey,
      input.providerMeta || {},
      input.operation,
    );
    return executeProcessOperation({
      process,
      beforeDispatch: () => {
        if (catalog) catalogAfterWait(catalog, input.vendor.key);
        beforeDispatch?.();
      },
      context,
      projectId: trim(input.request.extras?.projectId),
      writeAsset: writeGeneratedAsset, writeDeterministicAsset: writeGeneratedDeterministicAsset, signal: input.signal, stage: input.stage as AntigravityProcessStage, identity: { vendorKey: input.vendor.key, modelKey: input.model.modelKey, taskKind: input.request.kind }, antigravityPreflight: input.antigravityPreflight,
    });
  }
  const maxResponseBytes = vendorResponseLimitForKind(input.model.kind);
  const submit = {
    maxResponseBytes,
    paidSubmit: input.stage === "create",
    acceptanceOperation: input.operation,
  };
  const options = retry ? { ...submit, ...retry } : submit;
  if (input.operation.multipart) return runMultipartProfileOperation(input, (u, h, q, f) => {
    if (catalog) catalogAfterWait(catalog, input.vendor.key);
    beforeDispatch?.();
    return requestMultipart(input.vendor, input.apiKey, u, h, q, f, input.signal, options);
  });
  const localized = stageSubmitsReferences(input.stage) ? await localizeTaskReferences(
    input, () => catalogAfterWait(catalog, input.vendor.key), input.operation.assetIngestion, input.localAssetReader,
  ) : { value: input.request.extras, uploaded: 0 };
  beforeDispatch?.();
  const effectiveInput = localized.uploaded > 0 ? { ...input, request: { ...input.request, extras: localized.value as TaskRequest["extras"] } } : input;
  // 渲染、参考阶段检查与封存变换统一收口在 profileHttpRequest.compileProfileOperation；出网只认封存体。
  const compiled = await compileProfileOperation({
    vendor: effectiveInput.vendor,
    model: effectiveInput.model,
    apiKey: effectiveInput.apiKey,
    request: effectiveInput.request,
    operation: effectiveInput.operation,
    ...(effectiveInput.providerMeta ? { providerMeta: effectiveInput.providerMeta } : {}),
    afterBuild: (rendered) => assertNoReferencesOutsideSubmit(input.stage, rendered),
  });
  if (mediaResponseHandler) {
    return mediaResponseHandler({ ...compiled.transport, body: undefined, preview: compiled.preview, sealed: compiled.body });
  }
  if (catalog) await checkDispatchConnection(catalog, input.vendor.key);
  beforeDispatch?.();
  const { vendor, apiKey } = effectiveInput;
  const response = await sendProfileJson(vendor, apiKey, compiled.transport, compiled.body, input.signal, options);
  return { response, request: compiled.preview };
}
/** Normalize an upstream response into the shared TaskResult contract. */
export async function buildProfileTaskResult(input: {
  response: unknown;
  mapping: Mapping;
  operation: HttpOperation;
  request: TaskRequest;
  taskIdFallback: string;
  captureCreate?: { modeId?: string; idempotencyKey?: string };
  wantedKind: BillingModelKind;
  projectId?: string;
  nodeId?: string;
  /** S4-1:provenance 统一在本出口写(修主路径漏写根因),需要 vendor/model。 */
  vendor?: Vendor;
  model?: Model;
  apiKey?: string;
}): Promise<{ result: TaskResult; providerMeta: JsonRecord; unrecognizedStatus: string; actualCost?: ProviderCostActual }> {
  checkpointProfileCreate(input);
  const materialized = profileMediaTaskResult(input);
  if (materialized) {
    return materialized;
  }
  const { response, taskId, providerMeta, responseMapping } = profileResponseReceipt(input);
  const type: "image" | "video" | "audio" | "model3d" =
    input.wantedKind === "video" ? "video" : input.wantedKind === "audio" ? "audio" : input.wantedKind === "model3d" ? "model3d" : "image";
  // 「成没成、结果在哪」只有一种读法（tasks/taskResultReading，两台引擎共用）：先合同、再通用规则。
  const { status, unrecognizedStatus, assetUrls, rule: _rule, ...telemetry } = readTaskResponse({ response, responseMapping, statusMapping: input.mapping.statusMapping, wantedKind: expectedMediaKind(input.wantedKind), echoUrls: requestEchoUrls(input.request.extras), vendorKey: input.vendor?.key, trace: { vendor: input.vendor?.key, model: input.model?.modelKey } });
  const certification = await certifyTaskOutputAndSettleComfyCandidate({ request: input.request, modelKey: input.model?.modelKey, status, urls: assetUrls, kind: type });
  const assets = await materializeCertifiedComfyAssets({ certification, status, urls: assetUrls,
    materialize: (url, index) => input.projectId
      ? localizeTaskAsset(input.projectId, url, type, input.nodeId, input.vendor, certification.evidence[index])
      : Promise.resolve(unlocalizedTaskAsset(type, url)) });
  const lastFrame = status === "succeeded" && type === "video" && input.projectId && assets[0]
    ? await landTaskLastFrame(input.projectId, input.vendor, readTaskLastFrame({ vendorKey: input.vendor?.key, parameters: input.request.extras, createBody: input.mapping.create.body, response, videoUrl: assetUrls[0], echoUrls: requestEchoUrls(input.request.extras) }))
    : undefined;
  const logSettlement = (status === "succeeded" || status === "failed") && telemetry.settledCredits === undefined && Boolean(input.mapping.query) && input.operation !== input.mapping.create && (!input.mapping.result || input.operation === input.mapping.result)
    ? await readApimartRequestLogSettlement({ vendor: input.vendor, apiKey: input.apiKey, taskId, status })
    : undefined;
  const { settledCredits, settledUsd, actualCost } = readTaskCostActual({
    vendorKey: input.vendor?.key,
    telemetry,
    logSettlement,
  });
  const layers = status === "succeeded" ? layersForLandedResult(response, responseMapping, assetUrls.length, assets.length) : null;
  return {
    providerMeta,
    unrecognizedStatus,
    ...(actualCost ? { actualCost } : {}),
    result: {
      id: taskId,
      kind: input.request.kind,
      status,
      assets: lastFrame ? [{ ...assets[0], lastFrame }, ...assets.slice(1)] : assets,
      raw: input.response,
      ...telemetry,
      ...(settledCredits !== undefined ? { settledCredits } : {}),
      ...(settledUsd !== undefined ? { settledUsd } : {}),
      ...(layers ? { layers } : {}),
      ...(status === "failed" ? { error: taskFailureMessageFromResponse(response, responseMapping) } : {}),
      ...(status === "succeeded" && input.vendor && input.model
        ? { provenance: buildTaskProvenance({ vendor: input.vendor, model: input.model, request: input.request, vendorRequestId: taskId, actualCost }) }
        : {}),
    },
  };
}

type SendOptions = {
  beforeSend?: () => void | Promise<void>;
  idempotencyKey?: BoundIdempotencyKey;
  resendTurnedAway?: false;
  /** The integration session owns this capability outside the request payload. */
  comfyCertification?: { revisionId: string; assertCurrent: () => void };
};
/** `admission` 是这一次凭什么能发，必填：批过的那一份和手里这份先对上，才碰请求（后面会往里补默认值）。 */
export async function runTask(
  payload: unknown,
  admission: TaskAdmission,
  options?: SendOptions,
): Promise<TaskResult> {
  const raw = payload as { vendor?: string; request?: TaskRequest };
  assertApprovedPayload(raw, admission);
  return observeGenerationSubmit(raw.request, () => dispatchTask(raw, admission, options));
}

async function dispatchTask(
  raw: { vendor?: string; request?: TaskRequest },
  admission: TaskAdmission,
  options?: SendOptions,
): Promise<TaskResult> {
  const vendorKey = trim(raw.vendor);
  const request = raw.request;
  if (!vendorKey || !request) throw new Error("vendor and request are required");
  const kind = request.kind;
  const wantedKind = billingKindForTaskKind(kind);
  const modelKey = extractRequestModelKey(request.extras);
  const modeId = extractRequestModeId(request.extras) ?? "";
  const certification = options?.comfyCertification;
  if (trim(request.extras?.comfyCertificationRevisionId) && !certification) {
    throw new PreSendError("model-config", "A ComfyUI certification submission requires an active session.");
  }
  const catalog = await readCatalog("shared", "start");
  const validateCandidate = () => {
    certification?.assertCurrent();
    const candidate = resolveComfyCandidateExecution(request);
    if (!candidate || candidate.revisionId !== certification?.revisionId || candidate.vendor.key !== vendorKey) {
      throw new PreSendError("model-config", "The ComfyUI certification revision does not match the active session.");
    }
    return candidate;
  };
  const stagedCandidate = certification ? validateCandidate() : undefined;
  const { vendor, model, apiKey, customConfig } = stagedCandidate || findExecutableModel(vendorKey, modelKey, wantedKind, catalog);
  const projectId = trim(request.extras?.projectId), nodeId = trim(request.extras?.nodeId);
  const taskId = ["task", crypto.randomUUID()].join("-");
  const beforeDispatch = stagedCandidate
    ? () => { validateCandidate(); }
    : await confirmNewModelConnection(vendor, model, apiKey);
  const effectiveVendorKey = vendor.key;
  const mapping = stagedCandidate?.mapping || findTaskMapping(effectiveVendorKey, kind, model.modelKey, modeId, catalog);
  const idempotencyKey = mapping?.create.idempotency
    ? requireBoundIdempotencyKey(options?.idempotencyKey ?? request.extras?.idempotencyKey, `${vendor.key} ${model.modelKey} create`)
    : undefined;
  // 脚本、方式身份、参考数量、无头默认与出站提示词投影共用唯一准备入口（与约价同源）。
  const prepared = prepareGenerationRequest({
    vendor,
    model: model as Model,
    request,
    mapping,
    modeId,
    residueLabel: `${modelKey}/${modeId || "-"}`,
  });
  const { customCall, customCallScript, sendRoute, referenceSelection } = prepared;
  request.extras = prepared.request.extras;
  request.prompt = prepared.request.prompt;
  // 结果只能写成项目文件（脚本 saveFile、本机进程、同步配音、文件流视频）：没有项目号就在付费闸之前拒——不发请求、不起进程、不花钱（projectFileResult）。
  if (!projectId && resultOnlyLandsAsProjectFile(kind, mapping, customCallScript)) throw new Error(desktopT("tasks.resultNeedsProject"));
  const guardError = imageEditGuardRefusal(kind, request, Boolean(mapping) || Boolean(customCallScript), model.labelZh || model.modelKey, dispatchedCreateBody(sendRoute, mapping?.create?.body), modelModeBodies(catalog.mappings, effectiveVendorKey, model.modelKey, (model as Model).modelAlias, model.meta), referenceSelection,
    { ...sendRoute, checkedVideoMode: prepared.checkedVideoMode, paramMap: mapping?.create?.paramMap });
  if (guardError) throw guardError;
  if (customCallScript)
    return runCustomCallTask({ vendor, model, apiKey, customConfig, script: customCallScript, mapping: mapping ?? undefined, taskKind: customCall!.taskKind, modeId: customCall!.modeId, operation: mapping?.create, request, kind, wantedKind, projectId, nodeId, taskId, localizeTaskAsset, spendGate: admission.spendGate, beforeDispatch, ...(options?.beforeSend ? { beforeSend: options.beforeSend } : {}) }, catalog);
  if (usesSynchronousAudioRunner(wantedKind, mapping)) {
    await admission.spendGate({ nodeId, projectId, vendorKey: vendor.key, modelKey: model.modelKey, request });
    return runAudioTask({ vendor, model, apiKey, request, kind, taskId, projectId, nodeId, mapping,
      beforeDispatch: () => { catalogAfterWait(catalog, vendor.key); beforeDispatch(); } });
  }
  if (mapping) {
    assertFollowUpReferenceFreeBeforeSpend(mapping);
    await validateProfileRequestBeforeSpend({ vendor, model, apiKey, request, operation: mapping.create });
    if (!mapping.create.multipart && !mapping.create.process) {
      assertLocalAssetTransportReady(
        request.extras,
        assetIngestionResolver(vendor, catalog, mapping.create.assetIngestion),
        readNomiLocalAsset,
        assetLocalizationOptions(vendor, request.extras),
      );
    }
    const recipe = buildNormalizedRecipe({
      vendor,
      model,
      mappingId: trim((mapping as unknown as JsonRecord).id),
      request,
    });
    const fingerprint = recipeFingerprint(recipe);
    const cachedHit = readCachedTaskResult({ projectId, fingerprint, nodeId, extras: request.extras });
    if (cachedHit) return cachedHit as TaskResult;
    const antigravityPreflight = await prepareAntigravityCreateOperation({ vendorKey: effectiveVendorKey, modelKey: model.modelKey, taskKind: kind, operation: mapping.create, request });
    if (mapping.create.request_transform || antigravityPreflight) catalogAfterWait(catalog, vendor.key);
    beforeDispatch();
    await admission.spendGate({ nodeId, projectId, vendorKey: vendor.key, modelKey: model.modelKey, request }); // 缓存未命中 = 真要发给供应商：发之前核这一笔批没批过
    let createOperation = mapping.create;
    let executed;
    try {
      executed = await executeProfileOperation({ vendor, model, apiKey, request, operation: createOperation, stage: "create", idempotencyKey, antigravityPreflight, beforeDispatch, ...(options?.beforeSend ? { beforeSend: options.beforeSend } : {}) }, catalog);
    } catch (error) {
      const fallbackOp = chatImageFallbackOperation(error, createOperation, kind);
      if (!fallbackOp) throw error;
      catalogAfterWait(catalog, vendor.key);
      createOperation = fallbackOp;
      executed = await executeProfileOperation({ vendor, model, apiKey, request, operation: createOperation, stage: "create", idempotencyKey, antigravityPreflight, beforeDispatch, ...(options?.beforeSend ? { beforeSend: options.beforeSend } : {}) }, catalog);
    }
    const normalized = await buildProfileTaskResult({
      response: executed.response,
      captureCreate: { modeId, ...(idempotencyKey && createOperation.idempotency ? { idempotencyKey } : {}) },
      mapping,
      operation: createOperation,
      request,
      taskIdFallback: taskId,
      wantedKind,
      projectId,
      nodeId,
      vendor,
      model,
      apiKey,
    });
    if (idempotencyKey && createOperation.idempotency) normalized.result.idempotencyKey = idempotencyKey;
    // Completed metadata still requires the separate result GET; return the receipt before downloading.
    if (normalized.result.status === "succeeded" && !normalized.result.assets.length && mapping.result && mapping.query) normalized.result.status = "queued";
    if (!isTerminalTaskStatus(normalized.result.status) && mapping.query && !normalized.providerMeta.task_id && !normalized.providerMeta.query_id) {
      const missingTaskIdResult: TaskResult = { ...normalized.result, status: "failed", error: desktopT("tasks.missingTaskId") };
      traceVendorRequested(projectId, { runId: missingTaskIdResult.id, nodeId, recipe });
      traceVendorCompleted(projectId, {
        runId: missingTaskIdResult.id,
        nodeId,
        status: "failed",
        assetCount: 0,
      });
      rememberTaskResult(projectId, fingerprint, missingTaskIdResult);
      return missingTaskIdResult;
    }
    traceVendorRequested(projectId, { runId: normalized.result.id, nodeId, recipe });
    if (isTerminalTaskStatus(normalized.result.status)) {
      traceVendorCompleted(projectId, { runId: normalized.result.id, nodeId, status: normalized.result.status, assetCount: normalized.result.assets.length, ...(normalized.actualCost ? { cost: normalized.actualCost } : {}) });
      rememberTaskResult(projectId, fingerprint, normalized.result);
    }
    if (!isTerminalTaskStatus(normalized.result.status)) {
      admitTask(normalized.result.id, {
        vendor: effectiveVendorKey,
        request,
        raw: executed.response,
        mapping,
        model,
        providerMeta: normalized.providerMeta,
        projectId,
        nodeId,
        wantedKind,
        fingerprint,
      });
    }
    return normalized.result;
  }

  if (wantedKind === "text") return executeTextTask({ admission, catalog, vendor, model, apiKey, kind, request, taskId, beforeDispatch, resendTurnedAway: options?.resendTurnedAway });

  // Machine code, not only the wording: the canvas wraps pre-network failures as submission_not_sent and the card classifier reads that first.
  if (wantedKind === "video") throw new Error(tagNomiError("model-config", "Model is not configured: no declared video route for this mode. Provide a documented create/query/result declaration before generating."));
  const fallbackRecipe = buildNormalizedRecipe({ vendor, model, request });
  const fallbackFingerprint = recipeFingerprint(fallbackRecipe);
  const fallbackHit = readCachedTaskResult({
    projectId,
    fingerprint: fallbackFingerprint,
    nodeId,
    extras: request.extras,
  });
  if (fallbackHit) return fallbackHit as TaskResult;
  await admission.spendGate({ nodeId, projectId, vendorKey: vendor.key, modelKey: model.modelKey, request });
  // 核心键形状由 taskParamsGuard.NO_MAPPING_FALLBACK_BODY 声明并被测试钉死；体在装配主人里按该模型声明过的参数白名单组装。
  await checkDispatchConnection(catalog, vendor.key);
  beforeDispatch();
  const providerResponse = await sendNoMappingImageFallback({ vendor, model, apiKey, request });
  const remoteTaskId = extractTaskIdShared(providerResponse) || null;
  checkpointPaidResponse({ vendor, model, modeId: modeId || kind, source: "profile", remoteTaskId, taskId: remoteTaskId || taskId, rawAcceptance: providerResponse });
  const assetUrls = readTaskResponse({ response: providerResponse, responseMapping: null, statusMapping: undefined, wantedKind: expectedMediaKind(wantedKind) }).assetUrls; // 无 mapping 兜底提交也走唯一读法
  const upstreamTaskId = remoteTaskId || taskId;
  traceVendorRequested(projectId, { runId: upstreamTaskId, nodeId, recipe: fallbackRecipe });
  if (!assetUrls.length) {
    admitTask(upstreamTaskId, {
      vendor: vendorKey,
      request,
      raw: providerResponse,
      model,
      projectId,
      nodeId,
      wantedKind,
      fingerprint: fallbackFingerprint,
    });
    return { id: upstreamTaskId, kind, status: "queued", assets: [], raw: providerResponse };
  }
  const type: "image" | "video" | "audio" | "model3d" =
    wantedKind === "audio" ? "audio" : wantedKind === "model3d" ? "model3d" : "image";
  const assets: TaskResult["assets"] = await localizeTaskAssets(projectId, assetUrls, type, nodeId, vendor);
  const { settledCredits, settledUsd, actualCost } = readTaskCostActual({ vendorKey: vendor.key, response: providerResponse });
  const provenance = buildTaskProvenance({ vendor, model, request, vendorRequestId: upstreamTaskId, actualCost });
  traceVendorCompleted(projectId, { runId: upstreamTaskId, nodeId, status: "succeeded", assetCount: assets.length, ...(actualCost ? { cost: actualCost } : {}) });
  const finalResult: TaskResult = {
    id: upstreamTaskId,
    kind,
    status: "succeeded",
    assets,
    raw: providerResponse,
    ...(settledCredits !== undefined ? { settledCredits } : {}),
    ...(settledUsd !== undefined ? { settledUsd } : {}),
    provenance,
  };
  rememberTaskResult(projectId, fallbackFingerprint, finalResult);
  return finalResult;
}

export { fetchTaskResult } from "./tasks/taskResultQuery";
