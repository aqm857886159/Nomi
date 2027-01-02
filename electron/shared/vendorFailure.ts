// 供应商失败的结构化事实：错误类、状态码→类别查表、穿 IPC 的编码（唯一一处）。
//
// 2026-10-27 从 vendor/vendorHttp.ts 原样搬来：这几样只描述「失败长什么样」，不碰网络。留在 vendorHttp 里，
// 想读它的模块就得把整条 HTTP 传输（目录、代理、出站守卫……）一起 import 进来。pi 那座 NodeNext 岛装配
// provider 时，要按同一张表给 Agent 的失败编码（laneModelProvider → runtimeVendorError.modelCallFailure），
// 一拖进 vendorHttp 就把整个运行时编进岛里，岛编译当场红（logging/diskSafeFailure.ts 早先就为同一个原因抄过一份类别表）。
// vendorHttp 照旧把这几个名字转出去，已有的 import 不用改；会被编进岛里的轻模块直接从这里引。
import { PARAMETER_REJECTION_CODES } from "./observability/errorTaxonomyDomains";

/**
 * 供应商对这次提交的**回复**。执行器只在**真的收到了响应**之后才把它挂到错误上（两台发动机各一处：
 * 引擎 A `vendor/vendorHttp.ts` 的 `VendorRequestError`，引擎 B 的 `ApimartGenerationProviderError`）。
 * 没收到响应的失败永远没有它，于是永远到不了「明确拒绝 / 并发占满」那一档。
 */
export type ProviderAnswer = {
  /** 收到的 HTTP 状态码。 */
  httpStatus: number;
  /** 响应体是不是「失败信封」（HTTP 200 + 非成功 `code` 这一类）。 */
  envelopeFailure: boolean;
  /** 响应里有没有任务号。有任务号就可能已经受理，不算拒绝。 */
  taskIdReturned: boolean;
  concurrencyBusy?: boolean;
  /** 供应商在 429/503 响应头（retry-after-ms / Retry-After）里给的等待时长（毫秒）。 */
  retryAfterMs?: number;
};

export type VendorErrorCategory = "auth" | "balance" | "quota" | "input" | "server" | "network" | "timeout" | "unknown";

export type VendorErrorStructured = {
  vendorKey: string;
  method: string;
  url: string;
  httpStatus?: number;
  logicalCode?: number | string;
  /**
   * 失败那句话,截 256(防日志爆炸,§4.3)。只有服务商回了话(带 httpStatus / logicalCode)时它才是上游原话；连不上 / 超时 /
   * 本机拒发 / 跳转被拒 / 请求头守卫 / 响应超限这几支装的是本机的话。认「是不是服务商说的」看那两个字段，不看本字段
   * (渲染层 classifyError.vendorAnswered、audioTaskRunner 都这么认)。
   */
  upstreamMsg: string;
  /**
   * 上游**自己给的错误码**（`model_not_found` 这一类字符串标识；没有就不写）。状态码只说「请求有问题」，
   * 这个码才是它说的原因——渲染层分类优先读它（classifyError 的 UPSTREAM_CODE_KINDS），不靠 400 猜「参数不对」。
   */
  upstreamCode?: string;
  /**
   * 由 categorizeVendorFailure 统一判定。明确的余额拒绝优先于通用服务故障。
   */
  category: VendorErrorCategory;
  retryable: boolean;
  reasonCode?: "response_timeout" | "submission_transport";
  /**
   * 没等到答复的那几种失败里，请求到底发出去没有。true = 能证明一个字节都没出门（`outboundRequestWasNeverWritten`）；
   * false = 证明不了，或者已经收到过字，这时不许对人说「没发到」。不看是文字、图片还是视频。
   * 没带：图片、视频的请求还没说这件事（过渡，接着就收），以及升级前存下的老错误，照旧按类别说。
   */
  neverSent?: boolean;
};

export class VendorRequestError extends Error {
  readonly structured: VendorErrorStructured;
  declare readonly cause?: unknown;
  /** 只在**收到了响应**时才有：「提交有没有被受理」由 `outboundDispatchEvidence.providerExplicitlyRejected` 读它判。 */
  readonly providerAnswer?: ProviderAnswer;
  constructor(message: string, structured: VendorErrorStructured, providerAnswer?: ProviderAnswer, options?: { cause?: unknown }) {
    super(message);
    // 与原生 `new Error(msg, { cause })` 同形（非枚举）；app 工程的 lib 还没有 ErrorOptions 类型，所以手挂。
    if (options?.cause !== undefined) Object.defineProperty(this, "cause", { value: options.cause, enumerable: false, writable: true, configurable: true });
    this.name = "VendorRequestError";
    this.structured = structured;
    if (providerAnswer) this.providerAnswer = providerAnswer;
  }
}

/**
 * Electron IPC 的 promise rejection 只保留 message 字符串(自定义字段全丢)。
 * structured 经 base64 标记嵌进 message 穿过 IPC，generationFailureWire.ts 解析时复用本常量。
 */
export const VENDOR_ERROR_IPC_MARKER = "NOMI_VENDOR_ERR_B64::";

export function encodeVendorErrorMessage(error: VendorRequestError): string {
  return encodeStructuredErrorMessage(error.structured, error.message);
}

/** Reuse the established IPC marker for non-provider structured task errors. */
export function encodeStructuredErrorMessage(structured: Record<string, unknown>, message: string): string {
  const b64 = Buffer.from(JSON.stringify(structured), "utf8").toString("base64");
  return `${VENDOR_ERROR_IPC_MARKER}${b64}:: ${message}`;
}

/** 同时是 pi 回合重试能识别的终态标记。 */
export const INSUFFICIENT_QUOTA = "insufficient_quota";

/**
 * 上游自己说「钱不够 / 额度用完 / 花费到顶」的标识（`error.code` 或 `error.type` 里的那个词）。认到就是 balance、不可重试，
 * **先于状态码**：同一件事各家用的状态码不一样（one-api / new-api 回 403，OpenAI 回 429，APIMart / Anthropic 回 402），
 * 按状态码猜会把它说成「Key 无效」或「稍等重试」。只收各家公开源码 / 文档里写明的词，出处逐条在下面；不按供应商分支。
 */
const BALANCE_IDENTIFIERS: ReadonlySet<string> = new Set([
  // one-api `relay/controller/helper.go:76-77`、new-api `relaykit/types/error.go:89`：403 + 用户余额不够预扣
  "insufficient_user_quota",
  // one-api `relay/controller/helper.go:91`、new-api `relaykit/types/error.go:90`：403 + 令牌额度不够预扣
  "pre_consume_token_quota_failed",
  // OpenAI 错误码页（developers.openai.com/api/docs/guides/error-codes，2026-11-22）：账单 / 额度一族的 `error.type`，
  // 原话「Retrying billing, spend, or quota errors won't restore API access」；同页的四个 `error.code` 也在这里
  INSUFFICIENT_QUOTA,
  "credit_balance_exhausted",
  "organization_spend_limit_exceeded",
  "project_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
  // OpenAI 旧形状（社区帖实录：400 `invalid_request_error`「Billing hard limit has been reached」）
  "billing_hard_limit_reached",
  // APIMart 文本接口 402 文档：`error.type: payment_required`
  "payment_required",
  // Anthropic 错误表（platform.claude.com/docs/en/api/errors）：402 `billing_error`
  "billing_error",
]);

const AUTH_IDENTIFIERS: ReadonlySet<string> = new Set([
  "authentication_error",
  "permission_error",
  "invalid_api_key",
  "unauthorized",
  "forbidden",
]);

const QUOTA_IDENTIFIERS: ReadonlySet<string> = new Set([
  "rate_limit_error",
  "rate_limit_exceeded",
  "slow_down",
  "too_many_requests",
]);

const SERVER_IDENTIFIERS: ReadonlySet<string> = new Set([
  "server_error",
  "api_error",
  "overloaded_error",
  "upstream_error",
  "internal_error",
  "service_unavailable",
]);

const INPUT_IDENTIFIERS: ReadonlySet<string> = new Set([
  "invalid_request_error",
  "not_found_error",
  "request_too_large",
  "invalid_prompt",
  "context_length_exceeded",
  "model_context_window_exceeded",
  ...PARAMETER_REJECTION_CODES,
  "content_filter",
  "model_not_found",
]);

function matchesIdentifiers(
  fields: { readonly code?: string; readonly type?: string },
  table: ReadonlySet<string>,
): boolean {
  return [fields.code, fields.type].some((identifier) => identifier !== undefined && table.has(identifier));
}

// “no credits charged” 等未扣费说明和查不到余额数据的提示不代表余额耗尽。
const ACCOUNT_NOUN = "(?:balance|credits?|funds)";
const ACCOUNT_EXHAUSTED = new RegExp([
  "(?:余额|积分|点数|额度)(?:已)?(?:不足|不够|为负|用[尽完光]|耗[尽完])",
  String.raw`\b(?:insufficient|not enough|out of|exhausted|used up) (?:(?:your|the) )?(?:(?:account|user|remaining|current) )?${ACCOUNT_NOUN}\b`,
  String.raw`\bno (?:(?:account|user|remaining) )?${ACCOUNT_NOUN}\b(?! (?:card|were|was|is|are|charged|deducted|spent|billed|debited|data|info|information|details?|history|record|available|found|returned|loaded|fetched)\b)`,
  String.raw`\b${ACCOUNT_NOUN} (?:(?:is|are|has been|have been) )?(?:too low|insufficient|not enough|exhausted|depleted|used up|ran out)\b`,
].join("|"), "i");
const PAYMENT_REQUIRED = /\b(?:billing (?:hard |spend |usage )?limit (?:(?:has been|was|is) )?(?:reached|exceeded)|billing error|billing required|billing account (?:suspended|disabled|inactive)|payment required|arrears|recharge|top ?up|(?:purchase|add) (?:more )?credits?(?! card\b))\b|欠费|请充值/i;

/** 方案 B：原话只认明确的余额耗尽、付款要求或完整的 insufficient_quota。单凭 quota 或配额不判欠费。 */
export function detectBalance(message: string): boolean {
  // 带引号的回显有明确终点，保留引号外的拒绝原因。无引号时，提示词字段后的内容都可能来自用户。
  const withoutPromptEcho = message
    .replace(/(?:\bprompt|提示词)(?:\s*[:=：])?\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|“[^”]*”|「[^」]*」)/gi, " ")
    .replace(/(?:\bprompt|提示词)\s*[:=：].*/is, "");
  if (/\binsufficient_quota\b/i.test(withoutPromptEcho)) return true;
  const text = withoutPromptEcho.replace(/[\s_-]+/g, " ");
  return ACCOUNT_EXHAUSTED.test(text) || PAYMENT_REQUIRED.test(text);
}

const MAX_RETRY_AFTER_MS = 5 * 60_000;

/**
 * 按 OpenAI / AWS 官方 SDK 约定解析 `retry-after-ms` 与 `Retry-After`（秒数或 HTTP 日期）。
 * 缺失、非法或过去日期的负值归一化（非负封顶），不抛错。
 */
export function parseRetryAfterMs(
  headers: { get(name: string): string | null } | null | undefined,
  nowMs: number = Date.now(),
): number | undefined {
  if (!headers) return undefined;
  const rawMs = headers.get("retry-after-ms")?.trim();
  if (rawMs) {
    const parsedMs = Number(rawMs);
    if (Number.isFinite(parsedMs) && parsedMs >= 0) {
      return Math.min(MAX_RETRY_AFTER_MS, Math.ceil(parsedMs));
    }
  }
  const raw = headers.get("retry-after")?.trim();
  if (!raw) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(MAX_RETRY_AFTER_MS, Math.ceil(seconds * 1000));
    }
  }
  const parsedDate = Date.parse(raw);
  if (Number.isFinite(parsedDate)) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, Math.ceil(parsedDate - nowMs)));
  }
  return undefined;
}

const BUSY_ERROR_CODES: ReadonlySet<string> = new Set([
  "1002", // 秘塔 / MiniMax 并发或频率超限
  "rate_limit_exceeded",
  "rate_limit_error",
  "rate_limit",
  "too_many_requests",
  "slow_down",
  "throttling",
  "throttled",
  "throttling_exception",
  "concurrency_limit_exceeded",
  "concurrent_limit_exceeded",
  "too_many_concurrent_requests",
  "max_concurrency_exceeded",
  "concurrent_requests_exceeded",
]);

/** Only positive evidence of capacity or rate-limit rejection can authorize another paid dispatch. */
export function providerConcurrencyBusy(
  status: number,
  fields: { message: string; code?: string; type?: string; logicalCode?: number | string },
): boolean {
  if (status !== 429 || matchesIdentifiers(fields, BALANCE_IDENTIFIERS) || matchesIdentifiers(fields, AUTH_IDENTIFIERS)) return false;
  if ([fields.code, fields.type].some((id) => Boolean(id && (detectBalance(id) || /balance|credit|quota|billing|payment/i.test(id))))) return false;
  if (detectBalance(fields.message) || /quota|billing|余额|配额|积分|充值|timeout|timed out/i.test(fields.message)) return false;
  const codes = [fields.code, fields.type, fields.logicalCode !== undefined ? String(fields.logicalCode) : undefined]
    .filter((value): value is string => Boolean(value && value.trim()))
    .map((value) => value.trim().toLowerCase());
  if (codes.some((code) => BUSY_ERROR_CODES.has(code))) return true;
  const reason = fields.message.replace(/[_-]+/g, " ").trim();
  return /^too many (?:concurrent|simultaneous) (?:video |image )?(?:requests|tasks|jobs)\b/i.test(reason)
    || /^(?:maximum |max )?(?:concurrent|concurrency|simultaneous)(?: (?:video|image|generation|task|job|request)s?){0,3} limit (?:has been |is )?(?:reached|exceeded)\b/i.test(reason)
    || /^并发(?:任务|请求|数|量)*(?:已达上限|超限|限制|达到上限)/.test(reason);
}

type ErrorLike = {
  code?: unknown;
  providerAnswer?: unknown;
  syscall?: unknown;
  cause?: unknown;
  message?: unknown;
  name?: unknown;
  structured?: unknown;
};

/** DNS 解析失败：连接从未建立，请求不可能写出去。 */
const DNS_CODES = new Set(["ENOTFOUND", "EAI_AGAIN"]);

/** undici 建连阶段就超时/失败：同上。 */
const CONNECT_CODES = new Set(["UND_ERR_CONNECT_TIMEOUT", "ERR_SOCKET_CONNECTION_TIMEOUT"]);

/** TLS 握手阶段就失败（证书不被信任、主机名对不上）：握手没完成，应用层请求一个字节都没发。 */
const TLS_HANDSHAKE_CODES = new Set([
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

/** 对面在 TLS 握手完成前就把连接复位：同上，请求还没写。 */
const PRE_TLS_RESET = /before secure TLS connection was established|disconnected before secure TLS/i;

const TRANSPORT_CODES = new Set(["ECONNRESET", "EPIPE", "ETIMEDOUT", "ECONNABORTED"]);

export function asErrorLike(value: unknown): ErrorLike | null {
  return value && typeof value === "object" ? (value as ErrorLike) : null;
}

/** 把 `error.cause` 链摊平（最多 5 层，防自引用成环）。 */
export function causeChain(error: unknown): ErrorLike[] {
  const chain: ErrorLike[] = [];
  let current = asErrorLike(error);
  while (current && !chain.includes(current) && chain.length < 5) {
    chain.push(current);
    current = asErrorLike(current.cause);
  }
  return chain;
}

function provesNotWritten(node: ErrorLike): boolean {
  const code = typeof node.code === "string" ? node.code : "";
  // 建连阶段失败（`syscall: "connect"` 覆盖 ECONNREFUSED / EHOSTUNREACH / ENETUNREACH / 连接 ETIMEDOUT）。
  if (node.syscall === "connect") return true;
  if (DNS_CODES.has(code) || CONNECT_CODES.has(code) || TLS_HANDSHAKE_CODES.has(code)) return true;
  return code === "ECONNRESET" && typeof node.message === "string" && PRE_TLS_RESET.test(node.message);
}

/** 这次 `fetch()` 的失败，能不能证明请求一个字节都没写出去？证明不了就是 false。 */
export function outboundRequestWasNeverWritten(error: unknown): boolean {
  return causeChain(error).some(provesNotWritten);
}

/** 这次失败是不是连接层失败（连接被重置 / 对面关闭 / 头体超时），而不是供应商给了 HTTP 回复。 */
export function isTransportLevelFailure(error: unknown): boolean {
  return causeChain(error).some((node) => {
    const code = typeof node.code === "string" ? node.code : "";
    if (code.startsWith("UND_ERR_") || TRANSPORT_CODES.has(code)) return true;
    return typeof node.message === "string" && /socket hang up|other side closed/i.test(node.message);
  });
}

const UNREACHABLE_BROWSER_TEXT = /\b(?:failed to fetch|fetch failed|network\s*(?:error|request failed)|econnrefused|ehostunreach|enetunreach|err_connection_|err_name_not_resolved|err_internet_disconnected|err_network_changed|err_timed_out)\b/i;

/** 外部/浏览器层未收到 HTTP 答复的连接失败判断（复用 isTransportLevelFailure / outboundRequestWasNeverWritten，不另建错误码表）。 */
export function isExternalUnreachableError(error: unknown, message: string): boolean {
  if (/\bHTTP\s+[45]\d\d\b/i.test(message)) return false;
  if (isTransportLevelFailure(error) || outboundRequestWasNeverWritten(error)) return true;
  for (const node of causeChain(error)) {
    const code = typeof node.code === "string" ? node.code : "";
    if (code === "ECONNREFUSED" || code === "EHOSTUNREACH" || code === "ENETUNREACH") return true;
    const nodeMsg = typeof node.message === "string" ? node.message : "";
    if (node instanceof TypeError && /\bfetch\b/i.test(nodeMsg)) return true;
    if (UNREACHABLE_BROWSER_TEXT.test(nodeMsg)) return true;
  }
  return UNREACHABLE_BROWSER_TEXT.test(message);
}

/** 外部/供应商原文里明确表示「任务不存在 / 404」的判断。 */
export function isExternalTaskNotFoundMessage(message: string, upstreamMsg?: string): boolean {
  if (upstreamMsg && /\b(?:task|job)\s+(?:not\s+found|does\s+not\s+exist)|unknown\s+task\b/i.test(upstreamMsg)) {
    return true;
  }
  return /\bHTTP\s+404\b|\btask_not_found\b|\bnot_found_error\b/i.test(message);
}

/** 外部原文里 429 / 5xx 瞬态 HTTP 状态判断（仅在没有结构化载荷时兜底）。 */
export function isExternalTransientHttpMessage(message: string): boolean {
  return /\bHTTP\s+(?:429|5\d\d)\b/i.test(message);
}

/**
 * 失败 → 类别（三扇门共用这一张表：vendorHttp 的媒体请求、runtimeVendorError 的模型调用、localAssetFile 的上传）。
 * `fields` 是上游响应体里它自己给的标识（`pickUpstreamCode` / `pickUpstreamType`）；通用故障码和 5xx 不能盖过原话里明确的余额拒绝。
 */
export function categorizeVendorFailure(
  httpStatus?: number,
  logicalCode?: number | string,
  fields: { readonly code?: string; readonly type?: string; readonly message?: string } = {},
): { category: VendorErrorCategory; retryable: boolean } {
  if (matchesIdentifiers(fields, BALANCE_IDENTIFIERS) || httpStatus === 402) return { category: "balance", retryable: false };
  if (httpStatus === 409) return { category: "input", retryable: false };
  if (matchesIdentifiers(fields, AUTH_IDENTIFIERS)) return { category: "auth", retryable: false };
  if (matchesIdentifiers(fields, QUOTA_IDENTIFIERS)) return { category: "quota", retryable: true };
  // 网关也用 403 拒绝余额不足的请求。明确的鉴权标识已在上面处理，裸 403 仍按权限错误归类。
  if (httpStatus !== 401 && fields.message && detectBalance(fields.message)) {
    return { category: "balance", retryable: false };
  }
  if (matchesIdentifiers(fields, SERVER_IDENTIFIERS)) return { category: "server", retryable: true };
  const code = typeof httpStatus === "number" ? httpStatus : typeof logicalCode === "number" ? logicalCode : Number(logicalCode);
  if (Number.isFinite(code)) {
    if (code === 401 || code === 403) return { category: "auth", retryable: false };
    if (code === 402) return { category: "balance", retryable: false };
    if (code === 429) return { category: "quota", retryable: true };
    if (code === 400 || code === 422) return { category: "input", retryable: false };
    // 厂商业务码（≥1000，非 HTTP 状态码，如 RunningHub 1014/1007/1001）：是应用级拒绝（鉴权档/缺参/路径），
    // 重试无意义 → 非 retryable。放在 ≥500 之前，免被误判成「服务端可重试」白白重试几次。
    if (typeof httpStatus !== "number" && code >= 1000) return { category: "input", retryable: false };
    if (code >= 500) return { category: "server", retryable: true };
  }
  if (matchesIdentifiers(fields, INPUT_IDENTIFIERS)) return { category: "input", retryable: false };
  if (!Number.isFinite(code)) {
    if (httpStatus === undefined && (logicalCode === undefined || logicalCode === "")) {
      return { category: "network", retryable: true };
    }
    return { category: "unknown", retryable: false };
  }
  return { category: "unknown", retryable: false };
}

