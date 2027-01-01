import { checkpointPaidResponse } from "../productionRun/paidSubmissionReceipt";
import { profileAcceptanceIdentity } from "../tasks/responseParsing";
import { extractTaskId } from "../ai/requestPipeline";
import { isJsonRecord } from "../jsonUtils";
import { expectedMediaKind, readTaskCostActual, readTaskResponse, requestEchoUrls } from "../tasks/taskResultReading";
import { classifyUpstreamTaskStatus } from "../shared/taskStatus";
// 自定义调用脚本的**任务派发**（从 runtime.runTask 抽出，R12 巨壳门岗净减）。
// 与 mapping 路径同语义：指纹缓存 → 付费守卫 → 参考素材本地化 → 跑脚本 → 结果落地 → 溯源。
// localizeTaskAsset 是 runtime 内部函数（定义在那），注入进来避免 ↔ runtime 循环依赖；
// 其余依赖全是独立模块，本文件直接 import。
import crypto from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { buildNormalizedRecipe, buildTaskProvenance } from "../vendor/provenance";
import type { ProviderCostActual } from "../vendor/cost";
import { readCachedTaskResult, recipeFingerprint, rememberTaskResult } from "../vendor/fingerprintCache";
import type { TaskAdmission } from "../productionRun/runApprovedAdmission";
import { traceVendorCompleted, traceVendorRequested } from "../events/vendorCallTrace";
import { assertLocalAssetTransportReady, type IngestionResolver, type LocalAssetReader } from "./assetLocalization";
import { catalogAfterWait } from "./executableModel";
import { PreSendError } from "../shared/generationDefiniteSendRefusal";
import { readNomiLocalAsset, postJsonForAssetUpload, postMultipartForAssetUpload, putBinaryForAssetUpload } from "../assets/localAssetFile";
import { unlocalizedTaskAsset } from "../tasks/unlocalizedTaskAsset";
import { assertLayerSplitNotScriptRouted, scriptTransportExtras, taskTemplateParams, variantFromRequestExtras } from "./taskParams";
import { LAYER_SPLIT_MODE_ID } from "../shared/modelArchetypes/modeForInputs";
import { resolveModelArchetype } from "../shared/modelArchetypes";
import { collectCustomCallAssets, joinCustomCallUrl, runCustomCallScript } from "./customCallRunner";
import { WHOLE_SCRIPT_APPROVED } from "./customCallAdmission";
import { CustomCallScriptError, isScriptWrite } from "./customCallScriptError";
import { VendorRequestError } from "../shared/vendorFailure";
import { readCatalog, type CatalogView } from "./catalogStore";
import { assetIngestionResolver, assetLocalizationOptions, localizeForSend } from "./assetTransportRuntime";
import { writeGeneratedAsset } from "../assets/projectAssetStore";
import { trim } from "../jsonUtils";
import type { BillingModelKind, HttpOperation, Mapping, Model, Vendor } from "./types";
import type { TaskRequest, TaskResult } from "../runtime";

export type CustomCallDispatchInput = {
  vendor: Vendor;
  model: Model;
  apiKey: string;
  customConfig: Record<string, string>;
  script: string;
  taskKind: TaskRequest["kind"];
  modeId?: string;
  /** 这个模型在该桶上的 mapping create op（有才给）：脚本拿到的 params.model 与 HTTP 那条路同一个 owner 决定。 */
  operation?: HttpOperation;
  mapping?: Mapping;
  request: TaskRequest;
  kind: TaskRequest["kind"];
  /** image / video / model3d / text —— 文本 2026-08-12 解禁（此前被 runtime 挡在门外）。 */
  wantedKind: BillingModelKind;
  projectId: string;
  nodeId: string;
  taskId: string;
  /** 发出去之前的付费闸。由 runtime 注入，这里不自己选。 */
  spendGate: TaskAdmission["spendGate"];
  beforeSend?: () => void | Promise<void>;
  beforeDispatch?: () => void;
  /** runtime 内部的资产落地（注入避免循环依赖）。 */
  localizeTaskAsset: (
    projectId: string,
    assetUrl: string,
    type: "image" | "video" | "audio" | "model3d",
    nodeId?: string,
    vendor?: Pick<Vendor, "key" | "baseUrlHint">,
  ) => Promise<TaskResult["assets"][number]>;
};

export async function saveCustomCallMedia(input: Pick<CustomCallDispatchInput, "projectId" | "nodeId" | "model" | "vendor" | "taskId"> & { type: "image" | "video" | "audio" | "model3d" },
  bytes: Buffer, ext: string, contentType: string): Promise<string> {
  const { projectId, nodeId, model, vendor, taskId, type } = input;
  const written = await writeGeneratedAsset(projectId, bytes, `custom-call-${taskId}.${ext}`, contentType, {
    kind: "generated", source: "custom-call", ownerNodeId: nodeId || null, modelKey: model.modelKey, vendorKey: vendor.key,
  }, type) as { data?: { url?: string } } | undefined;
  if (!written?.data?.url) throw new Error("saveFile 落盘后没拿到 URL");
  return written.data.url;
}

/** 两种派发共用。无本地参考时不取上传目录。原链接探测、多步上传期间，借用的连接也可能换钥匙。 */
export async function localizeTaskReferences(
  input: Pick<CustomCallDispatchInput, "vendor" | "request" | "beforeSend" | "beforeDispatch">,
  source: CatalogView | (() => CatalogView),
  ingestion?: HttpOperation["assetIngestion"],
  read: LocalAssetReader = readNomiLocalAsset,
) {
  const { vendor, request } = input;
  const currentCatalog = typeof source === "function" ? source : () => catalogAfterWait(source, vendor.key);
  let prepared = typeof source === "function" ? undefined : source;
  const resolve = assetIngestionResolver(vendor, () => (prepared ??= currentCatalog()), ingestion);
  const channels = new Map<Parameters<IngestionResolver>[0], ReturnType<IngestionResolver>>();
  let refused: unknown;
  function beforeUpload() {
    if (refused) throw refused;
    try {
      input.beforeDispatch?.();
      const current = catalogAfterWait(prepared, vendor.key);
      if (current === prepared) return;
      const live = assetIngestionResolver(vendor, current, ingestion);
      for (const [kind, selected] of channels) {
        if (!isDeepStrictEqual(selected, live(kind))) {
          throw new PreSendError("model-config", "The upload connection changed before submission. Check it and try again.");
        }
      }
    } catch (error) {
      // 通道失败本可换下一家。目录失效要截住余下各跳，保留原本的拒发原因。
      refused = error;
      throw error;
    }
  }
  const localized = await localizeForSend(
    request.extras,
    (kind) => {
      const selected = resolve(kind);
      channels.set(kind, selected);
      return selected;
    },
    read,
    (...args) => { beforeUpload(); return postJsonForAssetUpload(...args); },
    (...args) => { beforeUpload(); return postMultipartForAssetUpload(...args); },
    assetLocalizationOptions(vendor, request.extras),
    (...args) => { beforeUpload(); return putBinaryForAssetUpload(...args); },
  ).catch((error: unknown) => { throw refused ?? error; });
  if (refused) throw refused;
  input.beforeDispatch?.();
  const pending = input.beforeSend?.();
  if (pending) await pending;
  // 创建请求在各自真正发送处复核，不能用有无上传或测试回调判断是否曾等待。
  return localized;
}

export async function runCustomCallTask(input: CustomCallDispatchInput, catalog?: CatalogView): Promise<TaskResult> {
  const { vendor, model, apiKey, customConfig, script, taskKind, modeId, request, kind, wantedKind, projectId, nodeId, taskId, spendGate } = input;
  const resolvedMode = modeId === LAYER_SPLIT_MODE_ID
    ? { layerSplit: { maxLayers: 1 } }
    : modeId
      ? resolveModelArchetype(model, { variant: (every) => variantFromRequestExtras(every, request.extras, model.modelKey) })?.modes.find((candidate) => candidate.id === modeId)
      : undefined;
  assertLayerSplitNotScriptRouted(resolvedMode, { sends: "script" });
  // S8 指纹缓存同语义：脚本内容进 recipe（改脚本=新配方），mappingId 槽复用为脚本指纹。
  const scriptHash = crypto.createHash("sha1").update(script).digest("hex").slice(0, 16);
  const recipe = buildNormalizedRecipe({ vendor, model, mappingId: `custom-call:${scriptHash}`, request });
  const fingerprint = recipeFingerprint(recipe);
  const cachedHit = readCachedTaskResult({ projectId, fingerprint, nodeId, extras: request.extras });
  if (cachedHit) return cachedHit as TaskResult;
  // 参考素材本地 URL → vendor 可达（与 mapping 路径同一套 localize，脚本拿到的 references 即成品 URL）。
  const uploadCatalog = catalog ?? readCatalog("shared");
  const transportExtras = scriptTransportExtras(request.extras);
  assertLocalAssetTransportReady(
    transportExtras,
    assetIngestionResolver(vendor, uploadCatalog),
    readNomiLocalAsset,
    assetLocalizationOptions(vendor, request.extras),
  );
  await spendGate({ nodeId, projectId, vendorKey: vendor.key, modelKey: model.modelKey, request }); // 本地资产/上传策略预检通过后才过付费闸
  const current = catalogAfterWait(uploadCatalog, vendor.key);
  input.beforeDispatch?.();
  traceVendorRequested(projectId, { runId: taskId, nodeId, recipe });
  const transportRequest = { ...request, extras: transportExtras };
  const localized = await localizeTaskReferences({ ...input, request: transportRequest }, current);
  const effectiveRequest =
    localized.uploaded > 0 ? { ...request, extras: localized.value as TaskRequest["extras"] } : transportRequest;
  const type: "image" | "video" | "audio" | "model3d" =
    wantedKind === "video"
      ? "video"
      : wantedKind === "audio"
        ? "audio"
        : wantedKind === "model3d"
          ? "model3d"
          : "image";
  const params = taskTemplateParams(effectiveRequest, { vendorKey: vendor.key, modelKey: model.modelKey, modelAlias: model.modelAlias, modelMeta: model.meta, operation: input.operation });
  catalogAfterWait(current, vendor.key);
  input.beforeDispatch?.();
  let executed;
  let lastActualCost: ProviderCostActual | undefined;
  try {
    executed = await runCustomCallScript({
      vendor,
      model,
      apiKey,
      customConfig,
      script,
      admission: WHOLE_SCRIPT_APPROVED,
      onHttpResponse: (call, response) => {
        const costMapping = input.mapping?.result?.response_mapping
          ?? input.mapping?.query?.response_mapping
          ?? input.operation?.response_mapping
          ?? null;
        const foundCost = readTaskCostActual({ vendorKey: vendor.key, response, responseMapping: costMapping }).actualCost;
        if (foundCost) lastActualCost = foundCost;
        if (!isScriptWrite(call.method)) return;
        const create = input.operation;
        const declaredUrl = create && new URL(joinCustomCallUrl(vendor.baseUrlHint || "", create.path));
        const actualUrl = new URL(call.url);
        const declared = create && declaredUrl && create.method.toUpperCase() === call.method.toUpperCase() && actualUrl.origin === declaredUrl.origin && actualUrl.pathname === declaredUrl.pathname;
        const id = declared ? trim(profileAcceptanceIdentity(response, create, "").providerMeta.task_id) : "";
        // Undeclared scripts can return an explicit job handle. Generic "id" on an upload/auth response is ambiguous.
        const queuedHandle = isJsonRecord(response) && ["queued", "running"].includes(classifyUpstreamTaskStatus(response.status)) ? trim(response.request_id) || trim(response.id) : "";
        const explicitHandle = isJsonRecord(response) && ("task_id" in response || "jobId" in response || "taskId" in response) ? extractTaskId(response) : "";
        const handle = id || (!create ? explicitHandle || queuedHandle : "");
        const mediaType = call.contentType.split(";")[0]?.trim().toLowerCase();
        if (Buffer.isBuffer(response) && mediaType?.startsWith(type + "/")) {
          checkpointPaidResponse({ vendor, model, modeId: modeId || taskKind, source: "assets", taskId,
            remoteTaskId: null, rawAcceptance: [`data:${mediaType};base64,${response.toString("base64")}`] });
          return;
        }
        if (!handle) {
          if (create && !declared) return;
          const media = readTaskResponse({ response, responseMapping: create?.response_mapping ?? null, statusMapping: input.mapping?.statusMapping,
            wantedKind: expectedMediaKind(wantedKind), echoUrls: requestEchoUrls(params) }).assetUrls;
          if (!media.length && !(declared && collectCustomCallAssets(response).length)) return;
        }
        checkpointPaidResponse({ vendor, model, modeId: modeId || taskKind, mapping: input.mapping, remoteTaskId: handle || null, taskId: handle || taskId,
          source: "script", rawAcceptance: response, scriptCall: { requestHash: call.requestHash, script, params, taskKind, modeId } });
      },
      prompt: trim(effectiveRequest.prompt),
      params,
      taskKind,
      modeId,
      // 上游只给字节流时的落地口：经生成产物关口（暂存 → 按任务种类解码校验 → 原子发布）写进本项目，脚本拿回
      // 一个能用的本地 URL——比拼 data URL 靠谱（几十 MB 的视频拼成 base64 会把整条链路撑爆）。期望类型只看任务种类，
      // 不信脚本给的后缀和 content-type。没项目的任务走不到这里：用到 saveFile 的脚本，runTask 在付费前就拒了（projectFileResult）。
      saveFile: (bytes, ext, contentType) => saveCustomCallMedia({ projectId, nodeId, model, vendor, taskId, type }, bytes, ext, contentType),
    });
  } catch (error) {
    // 只把本次提交自身的拒绝交给鉴权与余额分类。查询失败不能覆盖前一笔提交。
    const thrown = error instanceof CustomCallScriptError && !error.unconfirmedSubmission && error.causeError instanceof VendorRequestError
      ? error.causeError : error;
    traceVendorCompleted(projectId, { runId: taskId, nodeId, status: "failed", assetCount: 0, thrown, ...(lastActualCost ? { cost: lastActualCost } : {}) });
    throw thrown;
  }
  // 转写的正文与音频执行器一致，同时保留脚本的 choices 回执。
  if (executed.text !== undefined) {
    const textResult: TaskResult = {
      id: taskId,
      kind,
      status: "succeeded",
      assets: [],
      raw: {
        ...(kind === "transcribe" && { text: executed.text }),
        choices: [{ message: { role: "assistant", content: executed.text } }],
        customCall: true,
      },
      provenance: buildTaskProvenance({ vendor, model, request, vendorRequestId: taskId, actualCost: lastActualCost }),
    };
    traceVendorCompleted(projectId, { runId: taskId, nodeId, status: "succeeded", assetCount: 0, ...(lastActualCost ? { cost: lastActualCost } : {}) });
    rememberTaskResult(projectId, fingerprint, textResult);
    return textResult;
  }

  checkpointPaidResponse({ vendor, model, modeId: modeId || taskKind, mapping: input.mapping, remoteTaskId: null, taskId,
    source: "assets", rawAcceptance: executed.assets });
  const assets = await Promise.all(
    executed.assets.map((url) =>
      projectId ? input.localizeTaskAsset(projectId, url, type, nodeId, vendor) : unlocalizedTaskAsset(type, url),
    ),
  );
  const finalResult: TaskResult = {
    id: taskId,
    kind,
    status: "succeeded",
    assets,
    raw: { customCall: true, assets: executed.assets },
    provenance: buildTaskProvenance({ vendor, model, request, vendorRequestId: taskId, actualCost: lastActualCost }),
  };
  traceVendorCompleted(projectId, { runId: taskId, nodeId, status: "succeeded", assetCount: assets.length, ...(lastActualCost ? { cost: lastActualCost } : {}) });
  rememberTaskResult(projectId, fingerprint, finalResult);
  return finalResult;
}
