// 文本任务执行引擎（从 runtime.ts 抽出——规则 12 巨壳门岗）。2026-10-21 起走 pi-ai 单次调用的唯一核心
// （electron/agentLane/laneModelCall.mts，经 ai/modelCallBridge 过 CJS→ESM 桥），与 Agent 的一次性提问、接入说明卡编译器同一台发动机。
// 过去这里走的是 ai@4（streamTextTask），判活只数正文，思考型模型 30 秒就被掐（docs/audit/2026-10-21-text-stream-first-token-gate.md）。
//
// 回引 runtime 的 findExecutableModelForTask/billingKindForTaskKind（同 catalogCommit 的既定模式）：
// 调用都在函数体内（运行期），CommonJS 循环引用安全（runtime ↔ textTaskRunner 仅函数体互引，
// 无加载期互调）。
import crypto from "node:crypto";
import { readCatalog, type CatalogView } from "./catalog/catalogStore";
import { checkDispatchConnection } from "./catalog/executableModel";
import { confirmNewModelConnection } from "./catalog/catalogConnectionRefresh";
import { callModelOnce } from "./ai/modelCallBridge";
import { modelCallTransport } from "./ai/modelCallFetch";
import { readModelImage, ModelImageUnreadableError } from "./ai/modelImageInput";
import { modelCallFailure } from "./ai/runtimeVendorError";
import { nomiModelConfigFor } from "./ai/vendorModelConnection";
import { exponentialBackoffMs, retryWithBackoff } from "./shared/retryPolicy";
import { VendorRequestError } from "./shared/vendorFailure";
import { sanitizeForBroadCompat } from "./ai/promptSanitize";
import { runAntigravityTask } from "./ai/antigravityTask";
import { ANTIGRAVITY_VENDOR_KEY } from "./shared/antigravity";
import { allReferenceImages } from "./catalog/taskParamsReferences";
import { firstString, trim } from "./jsonUtils";
import { desktopT } from "./i18n";
import { billingKindForTaskKind, findExecutableModelForTask, type TaskRequest, type TaskResult } from "./runtime";
import type { Model, Vendor } from "./catalog/types";
import { assertApprovedPayload, type TaskAdmission } from "./productionRun/runApprovedAdmission";
import { buildNormalizedRecipe, type NormalizedRecipe } from "./vendor/provenance";
import { traceVendorCompleted, traceVendorRequested } from "./events/vendorCallTrace";

/** 用量页只需要知道哪家、哪个模型、哪一类；文字/识图不把整段提示词和对话历史写进项目事件日志。 */
function textTaskTraceRecipe(vendor: Vendor, model: Model, kind: TaskRequest["kind"]): NormalizedRecipe {
  return buildNormalizedRecipe({ vendor, model, request: { kind, prompt: "" } });
}

/** 迁移前的缺省温度（streamTextTask 没给就是 0.7）。 */
const DEFAULT_TEXT_TASK_TEMPERATURE = 0.7;

/** 对方让等超过这么久，就不替他干等了，直接把那句话给他看。 */
const LONGEST_ASKED_WAIT_MS = 60_000;

function abortError(): DOMException {
  return new DOMException("text stream aborted", "AbortError");
}

/** 对方明确没收的只有两种：太忙（429；没钱了的那种 429 不算）、一个字节都没写出去。再发一次不会多扣。 */
const wasTurnedAway = (error: unknown): boolean => error instanceof VendorRequestError && error.structured.retryable
  && (error.structured.httpStatus === 429 || error.structured.neverSent === true);

/**
 * 参考图 → 模型看得到的图片段。要了图却**一张都读不进** → 宁可报错也别让模型瞎编（「静默骗人」的收口闸，迁移前就有）：
 * 单图读不出原样抛那张图的错误（既有契约），多图全读不出走可国际化的收口文案。读得出几张就送几张（拆解一镜 3 帧，丢一帧照跑）。
 */
async function imageContent(urls: readonly string[], signal: AbortSignal | undefined) {
  const images: Array<{ type: "image"; data: string; mimeType: string }> = [];
  let firstError: unknown = null;
  for (const url of urls) {
    try {
      const image = await readModelImage(url, signal ? { signal } : {});
      images.push({ type: "image", data: Buffer.from(image.bytes).toString("base64"), mimeType: image.mimeType });
    } catch (error) {
      if (signal?.aborted) throw abortError();
      firstError ??= error;
    }
  }
  if (urls.length && !images.length) {
    if (urls.length === 1 && firstError instanceof Error) throw firstError;
    throw new ModelImageUnreadableError(desktopT("textTask.imagesUnreadable", { count: urls.length }), urls[0] ?? "");
  }
  return images;
}

// 文本任务的执行收口（单一真相）：runTask（收集最终）与 runTextTaskStream（逐字流式）
// 共用这一份——resolve 之后只差「传不传 onDelta / abortSignal」。付费闸就在这里：没有准入调不动它，过一次闸最多成一次。
export async function executeTextTask(input: {
  admission: TaskAdmission;
  catalog?: CatalogView;
  vendor: Vendor;
  model: Model;
  apiKey: string;
  kind: TaskRequest["kind"];
  request: TaskRequest;
  taskId: string;
  onDelta?: (delta: string) => void;
  abortSignal?: AbortSignal;
  beforeDispatch?: () => void;
  /** 一批并着发的（拆片子）写 false：太忙就停在那一镜说原话，由他点重试（2026-10-11 定）。 */
  resendTurnedAway?: false;
}): Promise<TaskResult> {
  const { extras } = input.request;
  const projectId = trim(extras?.projectId);
  const nodeId = trim(extras?.nodeId);
  const beforeDispatch = input.beforeDispatch ?? await confirmNewModelConnection(input.vendor, input.model, input.apiKey);
  beforeDispatch();
  await input.admission.spendGate({ nodeId, projectId,
    vendorKey: input.vendor.key, modelKey: input.model.modelKey, request: input.request });
  // image_to_prompt 走**多图**：视频拆解一次喂一镜的 3 帧（单帧会漏掉「出现又消失」的字幕/角标，
  // 实测同一镜 3 帧里下载弹窗只在第 3 帧）。单图调用方（浏览器「画面复刻」）传的 referenceImages 只有
  // 一个元素，行为完全不变。保留 main 的 {vendorKey, modelKey} 选择参数（ComfyUI 参考契约感知）。
  const imageUrls = input.kind === "image_to_prompt"
    ? allReferenceImages(input.request, { vendorKey: input.vendor.key, modelKey: input.model.modelKey })
    : [];
  const maxTokensValue = Number(extras?.maxTokens ?? extras?.max_tokens);
  const temperatureValue = Number(extras?.temperature);
  const signal = input.abortSignal;
  const recipe = textTaskTraceRecipe(input.vendor, input.model, input.kind);
  const succeeded = (text: string, finishReason?: string): TaskResult => ({
    id: input.taskId, kind: input.kind, status: "succeeded", assets: [],
    // raw 合成成 OpenAI choices 形状：渲染层既有的 extractTextFromChatRaw 零改动继续可用。
    raw: { choices: [{ message: { role: "assistant", content: text } }] },
    // finishReason 必须带出去：截断（`length`）这一类问题在下游**只能**靠它自证。
    ...(finishReason ? { finishReason } : {}),
  });

  if (input.vendor.key === ANTIGRAVITY_VENDOR_KEY) {
    if (input.catalog) await checkDispatchConnection(input.catalog, input.vendor.key);
    beforeDispatch();
    traceVendorRequested(projectId, { runId: input.taskId, nodeId, recipe });
    try {
      const result = await runAntigravityTask({ prompt: input.request.prompt, model: input.model.modelKey,
        imageUrls, signal, onDelta: input.onDelta, beforeDispatch });
      traceVendorCompleted(projectId, { runId: input.taskId, nodeId, status: "succeeded", assetCount: 0 });
      return { ...succeeded(result.text, "stop"), raw: { choices: [{ message: { role: "assistant", content: result.text } }], usage: result.usage } };
    } catch (error) {
      traceVendorCompleted(projectId, { runId: input.taskId, nodeId, status: "failed", assetCount: 0, thrown: error });
      throw error;
    }
  }

  // 收口 sanitize（P0-6）：prompt 统一 ASCII 可移植化（迁移前同语义）。
  const prompt = sanitizeForBroadCompat(input.request.prompt);
  const images = await imageContent(imageUrls, signal);
  const config = nomiModelConfigFor(input.vendor, input.model, input.apiKey);
  const transport = modelCallTransport({ modelId: config.modelId, knownSecrets: [input.apiKey] });
  const failure = (error: unknown, errorMessage?: string) => modelCallFailure({
    vendorKey: input.vendor.key, error, ...(errorMessage === undefined ? {} : { errorMessage }),
    attempt: transport.lastAttempt(), redact: transport.redact });
  let traced = false;
  const sendOnce = async (): Promise<TaskResult> => {
    if (input.catalog) await checkDispatchConnection(input.catalog, input.vendor.key);
    beforeDispatch();
    if (!traced) {
      traced = true;
      traceVendorRequested(projectId, { runId: input.taskId, nodeId, recipe });
    }
    const { message } = await callModelOnce({
      model: config,
      fetch: transport.fetch,
      content: images.length ? [{ type: "text", text: prompt }, ...images] : prompt,
      temperature: Number.isFinite(temperatureValue) ? temperatureValue : DEFAULT_TEXT_TASK_TEMPERATURE,
      ...(Number.isFinite(maxTokensValue) && maxTokensValue > 0 ? { maxTokens: maxTokensValue } : {}),
      // 库自带的重试连 5xx、超时、半路断线都会重发，那几种对方可能已经收了钱。再不再发只由下面按原因定。
      maxRetries: 0,
      // 有停止键的入口（流式）传 signal；一次性入口没有，核心自加整体兜底（协调 10-21 定，D2）。
      ...(signal ? { signal } : {}),
      // 只有正文进 onDelta；思考事件只说明「还活着」，判活由核心的看门狗管。
      ...(input.onDelta ? { onEvent: (event) => { if (event.type === "text_delta") input.onDelta!(event.delta); } } : {}),
    }).catch((error: unknown) => { throw failure(error); });
    if (message.stopReason === "aborted" || message.stopReason === "error") throw failure(undefined, message.errorMessage);
    const text = message.content.filter((part) => part.type === "text").map((part) => (part as { text: string }).text).join("");
    return succeeded(text, message.stopReason === "length" ? "length" : "stop");
  };
  try {
    const result = await retryWithBackoff(sendOnce, { retries: input.resendTurnedAway === false ? 0 : 2, initialDelayMs: 1_000, ...(signal ? { signal } : {}),
      shouldRetry: wasTurnedAway,
      delayAfterFailure: (_error, attempt) => {
        const last = transport.lastAttempt();
        const asked = last?.kind === "http" ? last.retryAfterMs : undefined;
        return asked === undefined ? exponentialBackoffMs(1_000, attempt - 1) : asked > LONGEST_ASKED_WAIT_MS ? null : asked;
      } });
    traceVendorCompleted(projectId, { runId: input.taskId, nodeId, status: "succeeded", assetCount: 0 });
    return result;
  } catch (error) {
    // 用户点了停止 = 取消：不是成功（不把残文本当结果）也不是错误（调用方按 AbortError 收尾，IPC 层不发 error）。
    const thrown = signal?.aborted ? abortError() : error;
    if (traced) traceVendorCompleted(projectId, { runId: input.taskId, nodeId, status: "failed", assetCount: 0, thrown });
    throw thrown;
  }
}

/**
 * 文本任务的流式入口：与 runTask 同源解析 vendor/model，但逐 token 回调 onDelta。给 textStreamIpc 用；非文本 kind 直接报错。
 * 点一次 = 记一单、最多成一次：模型和密钥先解出来（选错、缺密钥时什么都没记也没发），再记账，记下了才拿得到发的准入。
 * `streamId` 就是这一单的号，同一个号再来一次不会再发。
 */
export async function runTextTaskStream(
  streamId: string,
  payload: unknown,
  opts: { onDelta?: (delta: string) => void; abortSignal?: AbortSignal } = {},
): Promise<TaskResult> {
  const { vendor: vendorName, request } = payload as { vendor?: string; request?: TaskRequest };
  const vendorKey = trim(vendorName);
  if (!vendorKey || !request) throw new Error("vendor and request are required");
  const { kind } = request;
  const wantedKind = billingKindForTaskKind(kind);
  if (wantedKind !== "text") throw new Error(`runTextTaskStream 只处理文本任务，收到 kind=${kind}`);
  const catalog = await readCatalog("shared", "start");
  const selected = findExecutableModelForTask(vendorKey, firstString(request.extras?.modelKey, request.extras?.modelAlias), wantedKind, catalog);
  const beforeDispatch = await confirmNewModelConnection(selected.vendor, selected.model, selected.apiKey);
  const { claimAppTask } = await import("./productionRun/appOrder.js");
  const { abortSignal } = opts;
  if (abortSignal?.aborted) throw abortError();
  beforeDispatch();
  const task = claimAppTask(streamId, { vendor: selected.vendor.key, model: selected.model.modelKey, kind,
    prompt: request.prompt, params: request.extras ?? {}, source: { kind: "text" } });
  let failure: unknown;
  try {
    return await task.submit(async (order, admission) => {
      assertApprovedPayload(order, admission);
      try {
        return await executeTextTask({ admission, catalog, vendor: selected.vendor, model: selected.model, apiKey: selected.apiKey, kind,
          request: order.request as TaskRequest, taskId: `task-${crypto.randomUUID()}`, ...opts, beforeDispatch });
      } catch (error) {
        failure = error;
        throw error;
      }
    }, () => !abortSignal?.aborted) as TaskResult;
  } catch (error) {
    // 账上另记「没发出去 / 不知道成没成」；给他看的还是供应商那句原话和它的类别。
    throw failure ?? error;
  }
}
