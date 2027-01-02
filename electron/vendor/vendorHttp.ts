// vendor HTTP 出口(harness S4-0):从 runtime.ts(807/807 零余量)拆出,同时修
// 「错误压扁」根因(P2)——此前 throw 时把 httpStatus/逻辑码/上游消息全压成一个字符串,
// 下游 classifyGenerationError 只能正则反猜。现在错误在抛出那一刻保留结构:
// 下游(人话错误卡/事件日志/分类)读 structured,字符串 message 仅供展示兜底。
import {
  appendQueryParams,
  authQueryParams as buildAuthQueryParams,
  collectRequestSecretValues,
  looksLikeLogicalError,
  redactRequestSecrets,
} from "../ai/requestPipeline";
import { illegalHeaderRequestError, isJsonRecord, pickUpstreamCode, pickUpstreamMessage, pickUpstreamType, readNestedRecord } from "../jsonUtils";
import { fetchVendorWithBaseFallback } from "./vendorBaseFallback";
import { appFetch } from "../appFetch";
import type { HttpOperation, Vendor } from "../catalog/types";
import { vendorAuthSpec } from "../catalog/vendorAuthSpec";
import { isRedirectRefusal, networkFailureDetails, redactNetworkMessage, safeNetworkUrl } from "../networkErrorDetails";
import { deriveWireIdempotencyKey, requireBoundIdempotencyKey, type BoundIdempotencyKey, type WireIdempotencyKey } from "../shared/generationIdempotencyKey";
export { type BoundIdempotencyKey } from "../shared/generationIdempotencyKey";
import { containsHtmlMarkup } from "../shared/generationFailureDetect";
import { tagNomiError } from "../shared/nomiErrorCodes";
import { hasReturnedTaskId } from "../tasks/responseParsing";
import { BoundedResponseError, readBoundedResponseBytes } from "./boundedResponse";
import { providerDispatcher } from "../providerNetwork";
import { declaredContentLength } from "../hardenedFetch";
import { PROVIDER_MEDIA_IDLE_TIMEOUT_MS, providerMediaFileRetrievalTotalMs } from "../shared/assets/providerMediaRetrievalBudget";
import { createFreshConnectionDispatcher, leaveTimingToCaller } from "../systemProxy";
import { VENDOR_SUBMIT_TIMEOUT_MS } from "../shared/vendorSubmitTimeout";
import type { Dispatcher } from "undici";
import { authorizeSubmitDestination } from "./vendorOutboundGuard";
import { insidePaidSubmission, isTransportLevelFailure, outboundRequestWasNeverWritten } from "../outboundDispatchEvidence";
import { VendorRequestError, categorizeVendorFailure, parseRetryAfterMs, providerConcurrencyBusy } from "../shared/vendorFailure";
// 失败的结构化事实（错误类、类别查表、穿 IPC 的编码）住 shared/vendorFailure：它不碰网络，pi 岛也要引；这里照旧转出去，已有的 import 不用改。
export { VendorRequestError, categorizeVendorFailure, encodeStructuredErrorMessage, encodeVendorErrorMessage } from "../shared/vendorFailure";
export type { VendorErrorCategory, VendorErrorStructured } from "../shared/vendorFailure";

// 单次 vendor HTTP 请求的硬超时（堵无界阻塞 P2 根因：此前裸 fetch 无 timeout，vendor 一 hang
// 整条生成链 await 死，外部 MCP 端跟着永久转圈）。这里是查询、取消、小请求的那一档；付费提交另一档
// （同步出图要画几分钟才回话）。经 NOMI_VENDOR_HTTP_TIMEOUT_MS 可调，两档一起压。
const DEFAULT_VENDOR_HTTP_TIMEOUT_MS = 120_000;
export const DEFAULT_VENDOR_RESPONSE_MAX_BYTES = 8 * 1024 * 1024;
export const MEDIA_VENDOR_RESPONSE_MAX_BYTES = Math.ceil((25 * 1024 * 1024 * 4) / 3) + 1024 * 1024;

export type BinaryVendorResponse = {
  bytes: Buffer;
  contentType: string;
};

export function vendorResponseLimitForKind(kind: string): number {
  return kind === "image" || kind === "video" || kind === "audio" || kind === "model3d"
    ? MEDIA_VENDOR_RESPONSE_MAX_BYTES
    : DEFAULT_VENDOR_RESPONSE_MAX_BYTES;
}

/** 供应商请求的响应超时（含读响应体）。付费提交等得更久（`VENDOR_SUBMIT_TIMEOUT_MS`）；环境变量两种都压得住。 */
export function vendorHttpTimeoutMs(paidSubmit?: boolean): number {
  const raw = Number(process.env.NOMI_VENDOR_HTTP_TIMEOUT_MS);
  if (Number.isFinite(raw) && raw > 0) return raw;
  return paidSubmit ? VENDOR_SUBMIT_TIMEOUT_MS : DEFAULT_VENDOR_HTTP_TIMEOUT_MS;
}

function callerCancellation(signal?: AbortSignal): Error | null {
  if (!signal?.aborted) return null;
  if (signal.reason instanceof Error) return signal.reason;
  return new Error("Provider request cancelled");
}

/**
 * Vendor→primitive 鉴权 query 适配(从 runtime 迁来,全仓唯一)。鉴权说法整份来自 vendorAuthSpec。
 * 2026-09-21 从 `authQueryParams` 改名：与 requestPipeline 的同名函数并存时，读代码的人分不清
 * 手上这一个到底收不收 authScheme 那一族字段——而那正是方案词漏在读路上的土壤。
 */
export function vendorAuthQueryParams(vendor: Vendor, apiKey: string): Record<string, string> {
  return buildAuthQueryParams(vendorAuthSpec(vendor), apiKey);
}

type MediaTransferGuard = {
  /** 收到了一块字节：空闲计时重新起算。 */
  progress: () => void;
  /** 我们自己的哪个时限到点了（到点时已经 abort）；没到点 = null。 */
  expired: () => "idle" | "total" | null;
  idleMs: number;
  totalMs: number;
  stop: () => void;
};

/**
 * 文件响应拿到响应头之后的传输时限。整次请求的总定时器（NOMI_VENDOR_HTTP_TIMEOUT_MS，缺省 120s）只盖到响应头：
 * 它对所有请求一视同仁，一段一直在走的大下载也会被它半路掐断，重试又从零开始，于是文件大于「带宽 × 120s」就永远取不回
 * ——2026-09-28 取回预算修的是同一个病，URL 路读 shared/assets/providerMediaRetrievalBudget，这一支读同一份数字：
 *  · 空闲时限：连续这么久一块字节都没来 = 线路断了（受 vendor 超时封顶：调用方把超时设得更短，断线判得也更快）；
 *  · 总上限：按响应头声明的大小放宽（没声明按 2GiB 那一档），管「线路活着但太慢」。
 * 到点只 abort 并记下是哪一个，错误由调用处按同一套 timeout 类别抛出。
 */
function guardMediaTransfer(controller: AbortController, declaredBytes: number | null, vendorTimeoutMs: number): MediaTransferGuard {
  const idleMs = Math.min(PROVIDER_MEDIA_IDLE_TIMEOUT_MS, vendorTimeoutMs);
  const totalMs = providerMediaFileRetrievalTotalMs(declaredBytes);
  let expired: "idle" | "total" | null = null;
  let stopped = false;
  const expire = (which: "idle" | "total") => {
    if (stopped || controller.signal.aborted) return;
    expired = which;
    controller.abort(new DOMException("Provider media transfer timeout", "TimeoutError"));
  };
  const totalTimer = setTimeout(() => expire("total"), totalMs);
  let idleTimer = setTimeout(() => expire("idle"), idleMs);
  return {
    progress: () => {
      if (stopped) return;
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => expire("idle"), idleMs);
    },
    expired: () => expired,
    idleMs,
    totalMs,
    stop: () => {
      stopped = true;
      clearTimeout(totalTimer);
      clearTimeout(idleTimer);
    },
  };
}

type VendorRequestBaseOptions = {
  maxResponseBytes?: number;
  fetchImpl?: typeof fetch;
  retryOnNotWritten?: boolean;
  /** 这一发是付费提交（供应商收下就开始画、开始扣钱），不是查询、取消或下载。由组装请求的那一方点名。 */
  paidSubmit?: boolean;
  idempotencyDeclaration?: HttpOperation["idempotency"];
  logicalSuccessCodes?: readonly (number | string)[];
  /** Same operation used to decode a successful provider acceptance. */
  acceptanceOperation?: Pick<HttpOperation, "response_mapping" | "provider_meta_mapping">;
};

export type VendorRequestOptions = VendorRequestBaseOptions & (
  | { retryOnIdempotentFailure: true; idempotencyKey: BoundIdempotencyKey }
  | { retryOnIdempotentFailure?: false; idempotencyKey?: string }
);

/** 幂等头的唯一写入口：参数类型是 WireIdempotencyKey，内部身份键 / 普通字符串在类型上塞不进来。 */
function setWireIdempotencyHeader(headers: Record<string, string>, name: string, value: WireIdempotencyKey): void {
  // Fetch combines differently cased duplicates into a single comma-separated value.
  for (const existing of Object.keys(headers)) {
    if (existing.toLowerCase() === name.toLowerCase()) delete headers[existing];
  }
  headers[name] = value;
}

/**
 * 付费生成提交的共享传输核（JSON 与 multipart 两条 wire 同源，P1 不建并行版）：请求头守卫 → 超时 fetch →
 * 读体 → 逻辑错误信封识别 → 分诊抛 VendorRequestError。`bodyInit` 已是 fetch 可直发的形态
 * （字符串 JSON / FormData / undefined），本核不再关心 body 是什么形状。
 */
async function requestVendor(
  vendor: Vendor,
  apiKey: string,
  method: string,
  url: string,
  headers: Record<string, string>,
  query: Record<string, unknown>,
  bodyInit: BodyInit | undefined,
  signal?: AbortSignal,
  maxResponseBytes = DEFAULT_VENDOR_RESPONSE_MAX_BYTES,
  responseKind: "json" | "binary" | "file" = "json",
  options: VendorRequestOptions & {
    consumeResponse?: (response: Response, signal: AbortSignal, progress: () => void) => Promise<unknown>;
  } = {},
): Promise<unknown | BinaryVendorResponse> {
  const diagnosticUrl = safeNetworkUrl(url);
  const upperMethod = method.toUpperCase();
  const requestHeaders = { ...headers };
  const keyHeader = options.idempotencyDeclaration?.header?.trim() || "Idempotency-Key";
  const keyed = options.retryOnIdempotentFailure || (options.retryOnNotWritten && options.idempotencyKey);
  const wireKey: WireIdempotencyKey | undefined = keyed
    ? deriveWireIdempotencyKey(requireBoundIdempotencyKey(options.idempotencyKey, `${vendor.key} ${upperMethod} ${diagnosticUrl}`), options.idempotencyDeclaration?.shape)
    : undefined;
  if (wireKey) setWireIdempotencyHeader(requestHeaders, keyHeader, wireKey);
  const requestAuthQuery = vendorAuthQueryParams(vendor, apiKey);
  const finalUrl = appendQueryParams(url, { ...requestAuthQuery, ...query });
  const hasBody = bodyInit != null;
  // Error payloads are untrusted: upstreams regularly echo credentials in
  // message/detail fields. Exact values from this concrete request are the
  // primary boundary; redactNetworkMessage's format/query regexes remain a
  // defense-in-depth fallback. Redaction happens before any slice, throw, IPC,
  // run persistence, or UI projection can observe the value.
  const requestSecrets = collectRequestSecretValues({ apiKey, headers, authQuery: requestAuthQuery, query });
  const redactRequestMessage = (message: string, maximumLength = 8_192) =>
    redactNetworkMessage(
      redactRequestSecrets(message, requestSecrets),
      [],
      maximumLength,
    );
  // 发送前请求头守卫：fetch 遇到码点 > 255 的头值会同步抛 ByteString 错，被下面 catch
  // 误判成「网络超时」让用户白查网络（最常见来源=密钥混进中文/全角字符）。在这里先识别，
  // 抛 auth 类（不可重试）+ 说人话的 upstreamMsg，让错误卡指向「重新粘贴密钥」而非网络。
  const headerFailure = illegalHeaderRequestError(requestHeaders, { vendorKey: vendor.key, method: upperMethod, url: diagnosticUrl });
  if (headerFailure) throw Object.assign(headerFailure, { refusalCode: "request-header-invalid" as const });
  const timeoutMs = vendorHttpTimeoutMs(options.paidSubmit);
  const networkMessage = (error: unknown) => redactRequestMessage(
    networkFailureDetails(error)?.message ?? (error instanceof Error ? error.message : String(error)),
    256,
  );
  const fetchImpl = options.fetchImpl ?? appFetch;
  const fetchRequest = options.fetchImpl
    ? (target: string, init: RequestInit) => fetchImpl(target, init)
    : (target: string, init: RequestInit) => fetchVendorWithBaseFallback(target, init);
  // ── 密钥去向：带 key 的请求只去保存时确认的 origin ────────────────────────────────
  // 判据跑在这里而不是更下面，是因为「不扣费」这条承诺就是靠位置成立的：refusal 抛在
  // fetchVendorWithBaseFallback 之前，请求一个字节都没离开本机，供应商不可能计费
  // （与 vendorBaseFallback 文件头第 3 条同一个道理：连接未建立 ⇒ 不可能已计费）。
  const submitRefusal = await authorizeSubmitDestination({
    vendor,
    url: finalUrl,
    // 「这次带 key 了吗」不在守卫里重猜：`collectRequestSecretValues` 已经按这一次具体请求
    // 算过一遍（头、鉴权 query、query），复用同一个答案。
    carriesCredential: requestSecrets.length > 0,
  });
  // 授权是一段 await，于是**取消有了一个新的落点**：调用方在这段
  // 窗口里 abort，signal 已经是 aborted 而 fetch 还没被调用过。不在这里接住的话，取消要么被
  // 无声吞掉（照旧把付费请求发出去），要么落进一个已经 abort 的 signal 上、事件永不再触发。
  // 接住它，且原样抛出取消原因——与下面 catch 里的 callerCancellation 同一条纪律。
  const cancelledDuringAuthorization = callerCancellation(signal);
  if (cancelledDuringAuthorization) {
    throw cancelledDuringAuthorization;
  }
  if (submitRefusal) {
    throw new VendorRequestError(`Provider request refused by outbound policy at ${vendor.key} ${upperMethod} ${diagnosticUrl}: ${submitRefusal}`, {
      vendorKey: vendor.key,
      method: upperMethod,
      url: diagnosticUrl,
      upstreamMsg: submitRefusal,
      // network 类但**不可重试**：同一个目的地重试一万次都是同一堵墙，而这堵墙在本机。
      category: "network",
      retryable: false,
    });
  }
  // 付费提交与非 GET/HEAD 每次用**全新连接**，不与任何别的请求共用连接池：共享池里的空闲 keep-alive 连接
  // 可能已被对面关掉，那时抛出的 UND_ERR_SOCKET 和「请求写出去后连接被重置」一模一样，分不清哪个才是「没发出去」。
  // 显式供应商代理（`dispatcher`）本来就是每请求新建的，不重复造。判据与由来见 outboundDispatchEvidence.ts。
  // FormData generates a new boundary per fetch. Freeze it once for opted-in replays.
  if (options.retryOnIdempotentFailure && bodyInit instanceof FormData) {
    const encoded = new Response(bodyInit);
    requestHeaders["Content-Type"] = encoded.headers.get("content-type")!;
    bodyInit = await encoded.blob();
  }
  const dispatcher = providerDispatcher(vendor);
  const canRetry = upperMethod !== "GET" && upperMethod !== "HEAD";
  const submission = options.paidSubmit ?? (upperMethod === "POST");
  const transportEvidence = submission ? { reasonCode: "submission_transport" as const } : {};
  let response: Response;
  let bytes: Buffer;
  let attempt = 0;
  let allAttemptsNeverSent = true;
  let firstAmbiguousError: unknown;
  try {
    while (true) {
      let received: Response | undefined;
      let transfer: MediaTransferGuard | undefined;
      let freshDispatcher: Dispatcher | undefined;
      const controller = new AbortController();
      const relayAbort = () => controller.abort(signal?.reason);
      if (signal?.aborted) relayAbort();
      else signal?.addEventListener("abort", relayAbort, { once: true });
      const timer = setTimeout(() => controller.abort(new DOMException("Provider response timeout", "TimeoutError")), timeoutMs);
      try {
        const cancelled = callerCancellation(signal);
        if (cancelled) throw cancelled;
        if (!dispatcher && (options.paidSubmit || (upperMethod !== "GET" && upperMethod !== "HEAD"))) {
          freshDispatcher = await createFreshConnectionDispatcher(controller.signal, finalUrl);
        }
        // 经 vendorBaseFallback：主域被墙（连接从未建立）→ 零额度探测官方备用域 → 换线重发一次。
        // 仅连接层安全码触发重发；统一出口额外允许的预写重发也最多一轮。
        // 提交要等的时间比出网库缺省的响应头时限（300 秒）长：这一发只认上面那一个定时器。
        const route = dispatcher ?? freshDispatcher;
        received = await fetchRequest(finalUrl, {
          method: upperMethod,
          headers: requestHeaders,
          signal: controller.signal,
          ...(route ? { dispatcher: options.paidSubmit ? leaveTimingToCaller(route) : route } : {}),
          ...(hasBody ? { body: bodyInit } : {}),
        });
        if (responseKind === "file" && received.ok) {
          clearTimeout(timer);
          transfer = guardMediaTransfer(controller, declaredContentLength(received), timeoutMs);
          try { return await options.consumeResponse!(received, controller.signal, transfer.progress); }
          catch (error) { await received.body?.cancel().catch(() => undefined); throw error; }
        }
        bytes = await readBoundedResponseBytes(received, { maxBytes: maxResponseBytes, signal: controller.signal });
        response = received;
        break;
      } catch (error: unknown) {
        const cancellation = callerCancellation(signal);
        if (cancellation) throw cancellation;
        const notWritten = !received && outboundRequestWasNeverWritten(error);
        if (!notWritten) {
          allAttemptsNeverSent = false;
          firstAmbiguousError ??= error;
        }
        // A server rejection is final even when its response stream breaks.
        if (attempt === 0 && canRetry && (!received || received.ok)) {
          const isTimeoutAbort = controller.signal.aborted && controller.signal.reason?.name === "TimeoutError";
          if ((options.retryOnNotWritten && notWritten)
            || (options.retryOnIdempotentFailure
              && (notWritten || (!insidePaidSubmission() && (isTransportLevelFailure(error) || isTimeoutAbort))))) {
            attempt++;
            continue;
          }
        }
        if (!received) {
          // abort = 我们的超时，给一条说人话的 timeout 错误（仍归 network 类、可重试），而不是裸 "aborted"。
          const aborted = (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError"))
            || (error instanceof BoundedResponseError && error.code === "response_timeout");
          // 带密钥的请求被跳转：appFetch 按「凭据请求不跟随跳转」拒了。不是网络问题，重试只会再撞同一个跳转。
          if (isRedirectRefusal(error)) {
            const upstreamMsg = tagNomiError("credential-redirect", "provider endpoint redirected; request stopped to protect the key");
            throw new VendorRequestError(`Provider request refused redirect at ${vendor.key} ${upperMethod} ${diagnosticUrl}: ${upstreamMsg}`, {
              vendorKey: vendor.key,
              method: upperMethod,
              url: diagnosticUrl,
              upstreamMsg,
              category: "network",
              retryable: false,
            });
          }
          const upstreamMsg = aborted
            ? `请求超时（${Math.round(timeoutMs / 1000)}s 无响应）`
            : networkMessage(error);
          throw new VendorRequestError(`Provider request failed (network) at ${vendor.key} ${upperMethod} ${diagnosticUrl}: ${upstreamMsg}`, {
            vendorKey: vendor.key,
            method: upperMethod,
            url: diagnosticUrl,
            upstreamMsg,
            category: "network",
            neverSent: allAttemptsNeverSent,
            ...transportEvidence,
            retryable: true,
          },
            // 出站证据（建连前失败 / 写出后失败）只存在于 cause 链里；丢了它，`outboundRequestWasNeverWritten` 永远答「不知道」。
            undefined, { cause: allAttemptsNeverSent ? error : (firstAmbiguousError ?? error) });
        }
        if (received.status === 409) {
          throw new VendorRequestError("Provider request failed (HTTP 409)", {
            vendorKey: vendor.key, method: upperMethod, url: diagnosticUrl, httpStatus: 409,
            upstreamMsg: "HTTP 409", ...categorizeVendorFailure(409),
          }, undefined, { cause: error });
        }
        if (responseKind === "file" && received.ok) {
          const stalled = transfer?.expired();
          if (!stalled) throw error;
          const upstreamMsg = stalled === "idle"
            ? `下载停滞（${Math.round(transfer!.idleMs / 1000)}s 没有收到数据）`
            : `下载超过时限（${Math.round(transfer!.totalMs / 1000)}s）`;
          throw new VendorRequestError(`Provider request failed (timeout) at ${vendor.key} ${upperMethod} ${diagnosticUrl}: ${upstreamMsg}`, {
            vendorKey: vendor.key,
            method: upperMethod,
            url: diagnosticUrl,
            upstreamMsg,
            category: "timeout",
            retryable: true,
            reasonCode: "response_timeout",
          });
        }
        if (error instanceof BoundedResponseError && error.code === "response_timeout") {
          const upstreamMsg = `读取响应超时（${Math.round(timeoutMs / 1000)}s）`;
          throw new VendorRequestError(`Provider request failed (timeout) at ${vendor.key} ${upperMethod} ${diagnosticUrl}: ${upstreamMsg}`, {
            vendorKey: vendor.key,
            method: upperMethod,
            url: diagnosticUrl,
            upstreamMsg,
            category: "timeout",
            neverSent: false,
            retryable: true,
            reasonCode: submission ? "submission_transport" : "response_timeout",
          });
        }
        if (error instanceof BoundedResponseError && error.code === "response_too_large") {
          const upstreamMsg = "Provider response exceeded the safe size limit";
          throw new VendorRequestError(`Provider request failed (response limit) at ${vendor.key} ${upperMethod} ${diagnosticUrl}: ${upstreamMsg}`, {
            vendorKey: vendor.key,
            method: upperMethod,
            url: diagnosticUrl,
            upstreamMsg,
            category: "network",
            retryable: false,
          });
        }
        const aborted = error instanceof Error && error.name === "AbortError";
        const upstreamMsg = aborted
          ? `读取响应超时（${Math.round(timeoutMs / 1000)}s）`
          : networkMessage(error);
        throw new VendorRequestError(`Provider request failed (network) at ${vendor.key} ${upperMethod} ${diagnosticUrl}: ${upstreamMsg}`, {
          vendorKey: vendor.key,
          method: upperMethod,
          url: diagnosticUrl,
          upstreamMsg,
          category: "network",
          neverSent: false,
          ...transportEvidence,
          retryable: true,
        });
      } finally {
        clearTimeout(timer);
        transfer?.stop();
        signal?.removeEventListener("abort", relayAbort);
        if (freshDispatcher) void freshDispatcher.close().catch(() => undefined);
      }
    }
  } finally {
    if (dispatcher) void dispatcher.close().catch(() => undefined);
  }
  const contentType = String(response.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
  const looksJson = contentType === "application/json"
    || contentType.endsWith("+json")
    || /^[\s]*(?:\[|\{)/.test(bytes.subarray(0, 64).toString("utf8"));
  const mustInspectText = responseKind === "json" || !response.ok || looksJson;
  const text = mustInspectText ? bytes.toString("utf8") : "";
  let json: unknown = null;
  if (mustInspectText) {
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
  }
  const record = isJsonRecord(json) ? json : {};
  // Many providers (kie.ai and other Java/Spring backends) return HTTP 200 with
  // a logical-error envelope `{ code: 4xx/5xx, msg/message: "..." }` instead of
  // a real error status. Treat that as a failure too, otherwise we'd hand a
  // body with no asset URL to the result builder and report a silent dud.
  // A success-code vocabulary is an explicit provider/mapping declaration. With
  // no declaration, retain main's historical envelope semantics for user-owned
  // catalog calls, runtime profiles, and polling.
  const logicalCode = looksLikeLogicalError(record, options.logicalSuccessCodes);
  if (!response.ok || logicalCode != null) {
    // 键优先级表住 jsonUtils.pickUpstreamMessage（全仓唯一，onboarding 拉模型/测连接同读一份）。
    const rawUpstream = typeof json === "string" && !containsHtmlMarkup(json)
      ? redactRequestMessage(json.trim())
      : pickUpstreamMessage(record, redactRequestMessage);
    const statusLabel = logicalCode != null ? `code ${logicalCode}` : `HTTP ${response.status}`;
    // "No message available" is Spring's default placeholder — surface the URL
    // and status so the failure is diagnosable instead of opaque.
    const detail = rawUpstream && rawUpstream !== "No message available" ? rawUpstream : `(no detail from provider)`;
    const upstreamCode = pickUpstreamCode(record);
    const rawBusinessCode = [
      logicalCode,
      readNestedRecord(record, ["error", "code"]),
      readNestedRecord(record, ["response", "error", "code"]),
      readNestedRecord(record, ["errors", "code"]),
      readNestedRecord(record, ["base_resp", "status_code"]),
      record.code,
    ].find((value): value is number | string => (typeof value === "number" && Number.isFinite(value)) || (typeof value === "string" && value.trim() !== ""));
    const fields = {
      code: upstreamCode,
      type: pickUpstreamType(record),
      message: rawUpstream,
      ...(rawBusinessCode !== undefined ? { logicalCode: rawBusinessCode } : {}),
    };
    const retryAfterMs = parseRetryAfterMs(response.headers);
    const { category, retryable } = categorizeVendorFailure(response.ok ? undefined : response.status, logicalCode ?? undefined, fields);
    throw new VendorRequestError(`Provider request failed (${statusLabel}) at ${vendor.key} ${upperMethod} ${diagnosticUrl}: ${detail}`, {
      vendorKey: vendor.key,
      method: upperMethod,
      url: diagnosticUrl,
      ...(response.ok ? {} : { httpStatus: response.status }),
      ...(logicalCode != null ? { logicalCode } : {}),
      // 截了就带「…」如实说明后面还有（全文在 message 里，界面的技术详情看得到）；上限仍是 256 个字。
      upstreamMsg: detail.length > 256 ? `${detail.slice(0, 255)}…` : detail,
      ...(upstreamCode ? { upstreamCode } : {}),
      category,
      retryable,
    }, {
      httpStatus: response.status,
      envelopeFailure: logicalCode != null,
      taskIdReturned: hasReturnedTaskId(json, options.acceptanceOperation),
      ...(canRetry && providerConcurrencyBusy(response.status, fields) ? { concurrencyBusy: true } : {}),
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    });
  }
  return responseKind === "binary" ? { bytes, contentType } : json;
}

/** URL-in-JSON 提交（现有主路）：非 GET/HEAD 且有 body 时序列化成 JSON 发。 */
export async function requestJson(
  vendor: Vendor,
  apiKey: string,
  method: string,
  url: string,
  headers: Record<string, string>,
  query: Record<string, unknown>,
  body: unknown,
  signal?: AbortSignal,
  options: VendorRequestOptions = {},
): Promise<unknown> {
  const upperMethod = method.toUpperCase();
  const hasBody = upperMethod !== "GET" && upperMethod !== "HEAD" && body != null;
  const bodyInit = hasBody ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined;
  return requestVendor(vendor, apiKey, upperMethod, url, headers, query, bodyInit, signal, options.maxResponseBytes, "json", options);
}

/** Byte-in-body submission for synchronous media endpoints, with the same error, redaction and timeout contract as JSON. */
export async function requestBinary(
  vendor: Vendor,
  apiKey: string,
  method: string,
  url: string,
  headers: Record<string, string>,
  query: Record<string, unknown>,
  body: unknown,
  signal?: AbortSignal,
  options: VendorRequestOptions = {},
): Promise<BinaryVendorResponse> {
  const upperMethod = method.toUpperCase();
  const hasBody = upperMethod !== "GET" && upperMethod !== "HEAD" && body != null;
  const isMultipart = hasBody && typeof FormData !== "undefined" && body instanceof FormData;
  const effectiveHeaders = isMultipart
    ? Object.fromEntries(Object.entries(headers).filter(([key]) => key.toLowerCase() !== "content-type"))
    : headers;
  const bodyInit = hasBody
    ? (isMultipart || typeof body === "string" ? body : JSON.stringify(body))
    : undefined;
  return requestVendor(
    vendor,
    apiKey,
    upperMethod,
    url,
    effectiveHeaders,
    query,
    bodyInit,
    signal,
    options.maxResponseBytes,
    "binary",
    options,
  ) as Promise<BinaryVendorResponse>;
}

/**
 * multipart/form-data 提交（OpenAI 官方 /v1/images/edits 图生图等二进制文件上传端点）。POST FormData，
 * **不设 Content-Type**（fetch 自动加 boundary，手动设会缺 boundary 令服务器 400）。响应解析/错误分诊
 * 与 requestJson 共享 requestVendor 核。
 */
export async function requestMultipart(
  vendor: Vendor,
  apiKey: string,
  url: string,
  headers: Record<string, string>,
  query: Record<string, unknown>,
  form: FormData,
  signal?: AbortSignal,
  options: VendorRequestOptions = {},
): Promise<unknown> {
  const cleanHeaders = Object.fromEntries(
    Object.entries(headers).filter(([key]) => key.toLowerCase() !== "content-type"),
  );
  return requestVendor(vendor, apiKey, "POST", url, cleanHeaders, query, form, signal, options.maxResponseBytes, "json", options);
}

/**
 * File responses reuse the same authentication and redirect refusal; waiting for the response headers keeps the vendor
 * timeout, and the transfer after them is bounded by guardMediaTransfer. `consume` must call `progress` for every chunk it
 * receives — a download that stops calling it is, to the transport, a download that went silent.
 */
export async function requestMediaFile<T>(input: {
  vendor: Vendor; apiKey: string; url: string; headers: Record<string, string>; query: Record<string, unknown>;
  options?: VendorRequestOptions;
  signal?: AbortSignal; consume: (response: Response, signal: AbortSignal, progress: () => void) => Promise<T>;
}): Promise<T> {
  return requestVendor(input.vendor, input.apiKey, "GET", input.url, input.headers, input.query, undefined,
    input.signal, input.options?.maxResponseBytes, "file", { ...input.options, consumeResponse: input.consume }) as Promise<T>;
}
