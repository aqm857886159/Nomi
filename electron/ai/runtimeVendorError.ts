// 模型调用的失败 → 用户看得懂、渲染层认得出类别的错误（唯一一处）。
//
// 输入是**我们自己记下的事实**（传输层看到的状态码与原话、看门狗的相位、调用是被谁停的），不是 pi 的显示字符串：
// pi 把 HTTP 失败压成 `"<status>: <body>"`（pi-ai/dist/utils/error-body.js:111），那是它的展示格式，不是契约。
// 分类只查 vendorHttp 的 `categorizeVendorFailure` 一张表——图 / 视频侧、文本侧、Agent 一个口径。
//
// 2026-10-21 文本任务迁到 pi-ai 单次调用后，ai@4 那一份（aiSdkVendorError：拆 RetryError 壳、认 APICallError）删掉，
// 文本任务、编译器、lane 的 HTTP 事实都走这里。
import type { RuntimeErrorFacts } from '../shared/agentCapabilities/transportContracts';
import { laneAssistantFaultOf, type LaneModelTimeoutPhase } from '../shared/agentLane/laneAssistantFault';
import { MODEL_CALL_CEILING_ERROR } from '../shared/agentLane/modelCallPort';
import { isJsonRecord, pickUpstreamCode, pickUpstreamMessage, pickUpstreamType } from '../jsonUtils';
// 失败事实与文案只引轻模块：laneModelProvider（pi 的 NodeNext 岛）也编到这里，vendorHttp / i18n 会把整个运行时拖进那份编译。
import { VendorRequestError, categorizeVendorFailure } from '../shared/vendorFailure';
import { containsHtmlMarkup } from '../shared/generationFailureDetect';
import { desktopT } from '../desktopStrings';
import type { ModelCallAttempt } from './modelCallFetch';

/**
 * JSON 取消息字段（统一复用 jsonUtils.pickUpstreamMessage，不再维护私有副本），纯文本取片段。网页只保留在传输诊断中。
 * 中转常把真原因（如「官方算力限制，请等待一段时间后再进行使用」）只放在 body 里，状态行只有一句裸状态文本。
 */
function upstreamMessageFromBody(body: string): string {
  const trimmed = body.trim();
  if (!trimmed) return '';
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === 'string') return parsed.trim();
    if (isJsonRecord(parsed)) return pickUpstreamMessage(parsed).trim();
    return '';
  } catch {
    if (containsHtmlMarkup(trimmed)) return '';
  }
  return trimmed.replace(/\s+/g, ' ').slice(0, 300);
}

/**
 * 响应体里上游**自己给的**两格标识（`error.code` / `error.type`），与图 / 视频侧同一对取法（键优先级表全仓一份，`jsonUtils`）。
 * `code` 随载荷过 IPC；两格一起交 `categorizeVendorFailure` 归类。
 */
function identifiersFromBody(body: string): { code: string; type: string } {
  try {
    const parsed: unknown = JSON.parse(body.trim());
    return isJsonRecord(parsed) ? { code: pickUpstreamCode(parsed), type: pickUpstreamType(parsed) } : { code: '', type: '' };
  } catch {
    return { code: '', type: '' };
  }
}

/** HTTP / SSE 流内协议错误 / 网络 / 超时事实 → 结构化错误；取消与运行期错误不是服务商失败，返回 null。 */
export function vendorErrorFromRuntimeFacts(error: RuntimeErrorFacts, vendorKey: string): VendorRequestError | null {
  if (error.kind !== 'http' && error.kind !== 'timeout' && error.kind !== 'network') return null;
  const upstreamMsg = error.body ? upstreamMessageFromBody(error.body) : error.message;
  // 上游自己给的错误码与它说的话一起带过 IPC（和图 / 视频侧同一个 pickUpstreamCode）；Anthropic request_too_large 只写在 type。
  const identifiers = error.body ? identifiersFromBody(error.body) : { code: '', type: '' };
  const upstreamCode = identifiers.code || (identifiers.type === 'request_too_large' ? identifiers.type : '');
  const sseLogicalCode = error.kind === 'http' && error.status === undefined
    ? (identifiers.code || identifiers.type || 'sse_error')
    : undefined;
  // 有状态码就报状态码（与迁移前文本侧逐字一致：「（HTTP 429）上游原话」）；超时是我们自己的话，不再套一层前缀。
  const display = error.status !== undefined ? `（HTTP ${error.status}）${upstreamMsg}`
    : error.kind === 'timeout' ? upstreamMsg : `（请求失败）${upstreamMsg}`;
  return new VendorRequestError(display, {
    vendorKey, method: 'POST', url: error.url ?? '',
    ...(error.status !== undefined ? { httpStatus: error.status } : {}),
    ...(sseLogicalCode ? { logicalCode: sseLogicalCode } : {}),
    ...(error.kind === 'timeout' ? { reasonCode: 'response_timeout' as const } : {}),
    ...(error.kind === 'network' || error.kind === 'timeout' ? { neverSent: error.neverSent } : {}),
    upstreamMsg: upstreamMsg.slice(0, 256), ...(upstreamCode ? { upstreamCode } : {}),
    ...categorizeVendorFailure(error.status, sseLogicalCode, { ...identifiers, message: error.kind === 'http' ? upstreamMsg : undefined }),
  }, error.kind === 'http' && error.status !== undefined ? { httpStatus: error.status, envelopeFailure: true, taskIdReturned: false } : undefined);
}

const STALL_KEYS: Record<LaneModelTimeoutPhase, Parameters<typeof desktopT>[0]> = {
  'first-token': 'textTask.stall.firstToken',
  idle: 'textTask.stall.idle',
};

/** pi 的看门狗 / 重试判据给报文追加的分类标记（laneProviderGuard.normalizeProviderErrorText）：给 pi 看的，不给人看。 */
function withoutClassifierMarker(text: string): string {
  return text.replace(/\s*\[nomi-classified: [^\]]+\]\s*$/, '').trim();
}

/**
 * 一次模型调用失败了 → 交给调用方抛出去的那个错误。只认**最后那次尝试**的传输事实（`attempt`，modelCallFetch 每次尝试开头清掉
 * 上一次的）：重试之前那次 429 不许串成这一次断流的原因（独立验收 V-textmigrate F1）。
 *   · 服务商回了非 2xx：状态码 + 原话 + 上游自己的码（传输层记下的事实）；
 *   · 看门狗到点 / 整体兜底到点 / 流中途断了：我们自己的话（按相位说），结构化成 network，可重试；
 *   · 没拿到响应：network + 连接层原因（已抹密钥）+ 请求出没出门（传输层抓错当场认的）；
 *   · 其余（SSE 里包着的错误等，服务商给了原话但没有状态码）：原话。
 * 用户点的停止不经这里（调用方先认 AbortError）。
 * `redact`：传输层收集的、这次调用真正发出去的秘密——原话进错误文案（用户会在错误卡上看到）之前都过它（F2）。
 */
export function modelCallFailure(input: {
  vendorKey: string
  error?: unknown
  errorMessage?: string
  attempt: ModelCallAttempt | null
  redact?: (text: string) => string
}): Error {
  const { vendorKey, attempt } = input;
  // 本机守卫在出门前拦下的：守卫给的结构化失败就是事实（没发出去），不再按 pi 的那句话另猜。
  if (attempt?.kind === 'refused') return attempt.failure;
  const redact = input.redact ?? ((text: string) => text);
  if (input.error instanceof Error && input.error.name === MODEL_CALL_CEILING_ERROR) {
    const milliseconds = (input.error as Error & { milliseconds?: number }).milliseconds ?? 600_000;
    const message = desktopT('textTask.stall.overall', { minutes: Math.round(milliseconds / 60_000) });
    return vendorErrorFromRuntimeFacts({ kind: 'timeout', neverSent: false, message }, vendorKey)!;
  }
  if (attempt?.kind === 'http') {
    return vendorErrorFromRuntimeFacts({ kind: 'http', status: attempt.status, body: redact(attempt.body), url: redact(attempt.url), message: `HTTP ${attempt.status}` }, vendorKey)!;
  }
  const raw = redact(input.errorMessage ?? (input.error instanceof Error ? input.error.message : input.error === undefined ? '' : String(input.error)));
  if (attempt?.kind === 'response' && attempt.sseErrorBody) {
    return vendorErrorFromRuntimeFacts({
      kind: 'http',
      body: redact(attempt.sseErrorBody),
      url: redact(attempt.url ?? ''),
      message: withoutClassifierMarker(raw) || 'SSE error',
    }, vendorKey)!;
  }
  const fault = laneAssistantFaultOf(raw);
  if (fault?.kind === 'model-timeout') {
    return vendorErrorFromRuntimeFacts({ kind: 'timeout', neverSent: false, timeoutPhase: fault.phase,
      message: desktopT(STALL_KEYS[fault.phase], { seconds: fault.seconds }) }, vendorKey)!;
  }
  if (fault?.kind === 'stream-cut') return vendorErrorFromRuntimeFacts({ kind: 'timeout', neverSent: false, message: desktopT('textTask.streamCut') }, vendorKey)!;
  // 拿到了 2xx、读响应体时连接断了（传输层的事实）：同一句「中途断了」，不是 SDK 冒出来的裸 terminated（独立验收 N1）。
  if (attempt?.kind === 'response' && attempt.bodyBroken) {
    return vendorErrorFromRuntimeFacts({ kind: 'timeout', neverSent: false, message: desktopT('textTask.streamCut') }, vendorKey)!;
  }
  if (attempt?.kind === 'thrown') return vendorErrorFromRuntimeFacts({ kind: 'network', neverSent: attempt.neverSent, message: redact(attempt.reason) }, vendorKey)!;
  return new Error(withoutClassifierMarker(raw) || 'agent_lane_provider_error');
}
