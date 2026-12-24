// S4 · 上游错误归一的语料表（设计卡 docs/plan/2026-11-22-gen-chain-s4.md ★9 A 组）。
//
// 每一行都**三扇门各过一遍**：媒体请求（vendorHttp.requestJson）、模型调用（runtimeVendorError.vendorErrorFromRuntimeFacts）、
// 素材上传（localAssetFile.postWithUploadRetry）——只测归一函数会漏掉「某扇门没把响应体交进来」。
// 表本身也要能分辨对错：「什么都不做」（只按状态码，即改前）和「全拦」（4xx 一律当余额）两个替身各跑一遍，必须各有红行。
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { zhGenerationCommon } from "../../src/i18n/locales/generationCommon";
import { VendorRequestError, categorizeVendorFailure, encodeVendorErrorMessage, requestJson } from "./vendorHttp";
import type { VendorErrorCategory } from "../shared/vendorFailure";
import { vendorErrorFromRuntimeFacts } from "../ai/runtimeVendorError";
import { postWithUploadRetry } from "../assets/localAssetFile";
import { decideProblem } from "../shared/observability/errorTaxonomy";
import { readGenerationFailureEvidence } from "../shared/generationFailureDetect";
import { isJsonRecord, pickUpstreamCode, pickUpstreamMessage, pickUpstreamType } from "../jsonUtils";
import type { Vendor } from "../catalog/types";

const vendor = { key: "kie", authType: "bearer", baseUrlHint: "https://api.kie.ai" } as unknown as Vendor;

afterEach(() => {
  vi.unstubAllGlobals();
});

/** 仓库里的真实样本（2026-08-26 agnes 预检，new-api 网关）：第 1 条是模型无权访问，第 2 条是余额不够预扣。 */
const PAID_RECHECK = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../../outputs/agnes-gemini-preflight-20260826/paid-recheck.json"), "utf8"),
) as Array<{ http_status: number; error: string }>;

type Row = {
  readonly id: string;
  readonly source: string;
  readonly status: number;
  readonly body: unknown;
  readonly headers?: Record<string, string>;
  readonly category: VendorErrorCategory;
  readonly retryable: boolean;
};

const CORPUS: readonly Row[] = [
  { id: "1", source: "真实样本 paid-recheck.json 第 2 条：new-api 403 + 顶层 code + 中文两数",
    status: PAID_RECHECK[1]!.http_status, body: JSON.parse(PAID_RECHECK[1]!.error), category: "balance", retryable: false },
  { id: "2", source: "new-api i18n/locales/en.yaml:30 英文两数模板 + relaykit/types/error.go:89",
    status: 403, body: { error: { message: "Not enough quota to pre-consume for this request: ＄0.004000 remaining, ＄0.015000 required", type: "new_api_error", param: "", code: "insufficient_user_quota" } },
    category: "balance", retryable: false },
  { id: "3", source: "one-api relay/controller/helper.go:76 + adaptor/openai/util.go ErrorWrapper（type one_api_error）",
    status: 403, body: { error: { message: "user quota is not enough", type: "one_api_error", code: "insufficient_user_quota" } }, category: "balance", retryable: false },
  { id: "3b", source: "one-api relay/controller/helper.go:91：令牌额度不够预扣",
    status: 403, body: { error: { message: "token quota is not enough", type: "one_api_error", code: "pre_consume_token_quota_failed" } }, category: "balance", retryable: false },
  { id: "4", source: "真实样本 paid-recheck.json 第 1 条：403 team_model_access_denied（不是余额）",
    status: PAID_RECHECK[0]!.http_status, body: JSON.parse(PAID_RECHECK[0]!.error), category: "auth", retryable: false },
  { id: "403-balance", source: "付费走查：403 只有通用类型，原话明确要求充值",
    status: 403, body: { error: { message: "账户余额不足，请充值", type: "apimart_error" } }, category: "balance", retryable: false },
  { id: "403-prompt-echo", source: "403 回显无引号的提示词，画面里的字不代表欠费",
    status: 403, body: { error: { message: "Invalid prompt: draw a sign saying insufficient balance" } }, category: "auth", retryable: false },
  { id: "403-after-prompt", source: "引号外的余额拒绝仍然有效",
    status: 403, body: { error: { message: 'Rejected prompt: "draw a sign" due to insufficient balance' } }, category: "balance", retryable: false },
  { id: "403-permission", source: "403 明确的权限错误码优先于余额字样",
    status: 403, body: { error: { message: "Access denied: insufficient balance", type: "permission_error" } }, category: "auth", retryable: false },
  { id: "5", source: "APIMart 402 + code insufficient_user_quota",
    status: 402, body: { error: { message: "insufficient user quota", type: "new_api_error", code: "insufficient_user_quota" } }, category: "balance", retryable: false },
  { id: "6", source: "APIMart 文本接口 402 文档：type payment_required、无 code",
    status: 402, body: { error: { message: "Insufficient balance, please top up your account", type: "payment_required" } }, category: "balance", retryable: false },
  { id: "7", source: "APIMart 上传文档 402：标识在 type（uploads_images.md:198-206）",
    // 只留判定读的 type；文档里那句 message 和界面词典同字，不参与判定，略去
    status: 402, body: { error: { type: "insufficient_user_quota" } }, category: "balance", retryable: false },
  { id: "8", source: "Anthropic 错误表：402 billing_error",
    status: 402, body: { type: "error", error: { type: "billing_error", message: "Your credit balance is too low to access the API." } }, category: "balance", retryable: false },
  { id: "9", source: "方案反例 1：402 空响应体",
    status: 402, body: "", category: "balance", retryable: false },
  { id: "10", source: "方案反例 2：429 rate_limit_error + Retry-After（等待秒数没有读者，记残留）",
    status: 429, headers: { "retry-after": "12" }, body: { type: "error", error: { type: "rate_limit_error", message: "Number of request tokens has exceeded your per-minute rate limit" } },
    category: "quota", retryable: true },
  { id: "11", source: "OpenAI 429 rate_limit_exceeded",
    status: 429, body: { error: { message: "Rate limit reached for requests", type: "requests", param: null, code: "rate_limit_exceeded" } }, category: "quota", retryable: true },
  { id: "12", source: "方案反例 3：400 invalid_request_error + param size（字段没有读者，记残留）",
    status: 400, body: { error: { message: "Invalid size", type: "invalid_request_error", param: "size", code: null } }, category: "input", retryable: false },
  { id: "13", source: "401",
    status: 401, body: { error: { message: "Incorrect API key provided", type: "invalid_request_error", code: "invalid_api_key" } }, category: "auth", retryable: false },
  { id: "13a", source: "OpenAI 错误码页（2026-11-22）：429 + type insufficient_quota + code credit_balance_exhausted",
    status: 429, body: { error: { message: "You exceeded your current quota, please check your plan and billing details.", type: "insufficient_quota", param: null, code: "credit_balance_exhausted" } },
    category: "balance", retryable: false },
  { id: "13a-spend", source: "OpenAI 错误码页：429 organization_spend_limit_exceeded（限额，归 balance，协调 h①）",
    status: 429, body: { error: { message: "Organization spend limit exceeded", type: "insufficient_quota", code: "organization_spend_limit_exceeded" } }, category: "balance", retryable: false },
  { id: "13b", source: "OpenAI 错误码页：429 rate_limit_error + code slow_down（真限流）",
    status: 429, body: { error: { message: "Please slow down", type: "rate_limit_error", code: "slow_down" } }, category: "quota", retryable: true },
  { id: "14", source: "new-api 模板，单位是 token 数（logger/logger.go:152-176；数字本刀不解析）",
    status: 403, body: { error: { message: "Not enough quota to pre-consume for this request: 120 remaining, 4096 required", type: "new_api_error", code: "insufficient_user_quota" } },
    category: "balance", retryable: false },
  { id: "billing-hard-limit", source: "OpenAI 旧形状：400 invalid_request_error + code billing_hard_limit_reached",
    status: 400, body: { error: { message: "Billing hard limit has been reached", type: "invalid_request_error", param: null, code: "billing_hard_limit_reached" } },
    category: "balance", retryable: false },
  { id: "max_tokens-4719", source: "openai/openai-python#4719 原话：400 param=max_tokens（上限给大了，是请求错，不重试）",
    status: 400, body: { error: { message: "max_tokens is too large: 59812. This model supports at most 4096 completion tokens, whereas you provided 59812.", type: null, param: "max_tokens", code: null } },
    category: "input", retryable: false },
  { id: "max_tokens-weaviate", source: "Weaviate 社区帖原话：同一句，上限超 1",
    status: 400, body: { error: { message: "max_tokens is too large: 4097. This model supports at most 4096 completion tokens, whereas you provided 4097.", type: "invalid_request_error", param: "max_tokens", code: null } },
    category: "input", retryable: false },
  { id: "anthropic-400-spend", source: "Anthropic 错误表：组织花费上限是 400 invalid_request_error（没有通用字段能分，本刀不改，记残留）",
    status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "You have reached your specified API usage limits." } }, category: "input", retryable: false },
  { id: "5xx-balance-code", source: "中转 500 + 余额码（结构先于状态码）",
    status: 500, body: { error: { message: "账户余额不足，请充值后重试", code: "insufficient_user_quota" } }, category: "balance", retryable: false },
  { id: "plain-balance", source: "500 纯文本余额不足",
    status: 500, body: zhGenerationCommon.observability.error.balance.reason, category: "balance", retryable: false },
  { id: "wrapped-credit", source: "网关只给通用错误类型，具体原因在原话里",
    status: 502, body: { error: { type: "upstream_error", message: "Your credit balance is too low" } }, category: "balance", retryable: false },
  { id: "insufficient-quota-code", source: "429 带明确余额码，原话只说配额超限",
    status: 429, body: { error: { code: "insufficient_quota", message: "Quota exceeded" } }, category: "balance", retryable: false },
  { id: "credits-exhausted", source: "积分耗尽",
    status: 500, body: "Credits exhausted", category: "balance", retryable: false },
  { id: "insufficient-funds", source: "资金不足",
    status: 503, body: "Insufficient funds", category: "balance", retryable: false },
  { id: "billing-spend-limit", source: "已达账单支出上限",
    status: 503, body: "Billing spend limit reached", category: "balance", retryable: false },
  { id: "billing-limit-lookup-timeout", source: "查询账单限额超时且未扣费仍可重试",
    status: 503, body: "Billing limit lookup timed out. No credits charged.", category: "server", retryable: true },
  { id: "add-credit-card-form", source: "加载绑卡表单失败不能误判成余额不足",
    status: 503, body: "Failed to load the Add credit card form.", category: "server", retryable: true },
  { id: "http-402-overrides-upstream-error", source: "402 优先于通用服务端错误类型",
    status: 402, body: { error: { type: "upstream_error", message: "Upstream error" } }, category: "balance", retryable: false },
  { id: "http-409-balance-code", source: "409 携带明确余额错误码仍判余额不足",
    status: 409, body: { error: { code: "insufficient_quota", message: "Insufficient quota" } }, category: "balance", retryable: false },
  { id: "billing-account-suspended", source: "计费账户已停用",
    status: 503, body: "Billing account suspended", category: "balance", retryable: false },
  { id: "quota-purchase-credits", source: "配额耗尽后明确要求购买积分",
    status: 503, body: "Quota exceeded. Please purchase more credits.", category: "balance", retryable: false },
  { id: "quota-not-rate-limit", source: "原话保留了完整的 insufficient_quota 错误码",
    status: 503, body: "You exceeded your current quota: insufficient_quota. This is not a rate limit error.", category: "balance", retryable: false },
  { id: "quota-exhausted", source: "仅说配额耗尽，保留服务器错误",
    status: 500, body: { message: "Quota exhausted" }, category: "server", retryable: true },
  { id: "quota-exhausted-zh", source: "中文配额耗尽也不能确定欠费",
    status: 503, body: "配额已耗尽", category: "server", retryable: true },
  { id: "quota-exceeded", source: "单独的配额超限原话",
    status: 503, body: "Quota exceeded", category: "server", retryable: true },
  { id: "quota-exceeded-429", source: "同样的 429 和原话，无余额码时保留限流",
    status: 429, body: { error: { message: "Quota exceeded" } }, category: "quota", retryable: true },
  { id: "account-quota", source: "账户配额超限也不能确定欠费",
    status: 503, body: "Account quota exceeded", category: "server", retryable: true },
  { id: "quota-for-account", source: "账户范围写在配额超限之后",
    status: 503, body: "Quota exceeded for your account", category: "server", retryable: true },
  { id: "current-quota", source: "当前配额超限，原话未附错误码",
    status: 503, body: "You exceeded your current quota", category: "server", retryable: true },
  { id: "insufficient-quota-prose", source: "空格分隔的普通文字不能当作错误码",
    status: 429, body: "Insufficient quota", category: "quota", retryable: true },
  { id: "user-quota-per-minute", source: "用户配额按每分钟请求数限制",
    status: 429, body: "User quota exceeded: 60 requests per minute", category: "quota", retryable: true },
  { id: "quota-slash-minute", source: "斜线标明每分钟请求数限制",
    status: 429, body: "Quota exceeded: 60 requests/minute", category: "quota", retryable: true },
  { id: "quota-selected-model", source: "所选模型的配额超限仍可重试",
    status: 503, body: "Quota exceeded for the selected model", category: "server", retryable: true },
  { id: "daily-user-quota", source: "用户在单个模型上的每日限额",
    status: 503, body: "Daily user quota exceeded for this model", category: "server", retryable: true },
  { id: "daily-model-quota-exhausted", source: "模型每日配额耗尽仍可重试",
    status: 503, body: "Daily quota exhausted for this model", category: "server", retryable: true },
  { id: "daily-model-quota-exhausted-zh", source: "模型每日配额耗尽仍可重试（中文）",
    status: 503, body: "模型每日配额已耗尽", category: "server", retryable: true },
  { id: "daily-model-quota", source: "模型每日限额保留 503 和服务商原话",
    status: 503, body: "Daily quota exceeded for this model", category: "server", retryable: true },
  { id: "daily-model-quota-zh", source: "模型每日限额不代表欠费",
    status: 503, body: "模型每日配额超限", category: "server", retryable: true },
  { id: "rate-quota", source: "每分钟请求数或 token 数超限",
    status: 429, body: "RPM/TPM quota exceeded", category: "quota", retryable: true },
  { id: "balance-timeout", source: "查余额超时不等于余额不足",
    status: 503, body: { message: "账户余额查询超时" }, category: "server", retryable: true },
  { id: "no-credits-charged", source: "未扣费说明不能误判成余额不足",
    status: 500, body: { error: { message: "Internal Server Error: no credits were charged" } }, category: "server", retryable: true },
  { id: "billing-service-unavailable", source: "计费服务不可用且未扣费仍可重试",
    status: 503, body: "Billing service unavailable. No credits charged.", category: "server", retryable: true },
  { id: "no-balance-data", source: "余额数据不可用不能误判成余额不足",
    status: 500, body: { error: { message: "Gateway timeout: no balance data available" } }, category: "server", retryable: true },
  { id: "prompt-echo-credit-card", source: "错误文案里的英文提示词回显不能误判成余额不足",
    status: 500, body: { error: { message: 'Internal Server Error: prompt "a poster saying NO CREDIT CARD REQUIRED"' } }, category: "server", retryable: true },
  { id: "prompt-echo-escaped-quotes", source: "提示词回显里的转义引号不能提前结束回显",
    status: 503, body: 'Internal Server Error: prompt "show \\"insufficient_quota\\" on screen"', category: "server", retryable: true },
  { id: "json-prompt-echo-no-message", source: "无结构化 error message 时不得扫描 JSON 里的 prompt 字段",
    status: 500, body: { prompt: "画一张写着余额不足的屏幕" }, category: "server", retryable: true },
  { id: "json-array-prompt-echo", source: "顶层 JSON 数组不得回退扫描原始 prompt 字符串",
    status: 500, body: [{ prompt: "画一张写着余额不足的屏幕" }], category: "server", retryable: true },
  { id: "5xx", source: "500 无码",
    status: 500, body: { error: { message: "upstream error" } }, category: "server", retryable: true },
  { id: "anthropic-413-too-large", source: "Anthropic 413 request_too_large（协议标准上下文/请求体超长）",
    status: 413, body: { type: "error", error: { type: "request_too_large", message: "Request exceeds the maximum size" } }, category: "input", retryable: false },
  { id: "anthropic-529-overloaded", source: "Anthropic 529 overloaded_error（服务商过载可重试）",
    status: 529, body: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, category: "server", retryable: true },
  { id: "openai-400-context-length", source: "OpenAI 400 context_length_exceeded",
    status: 400, body: { error: { message: "This model's maximum context length is 128000 tokens.", type: "invalid_request_error", code: "context_length_exceeded" } }, category: "input", retryable: false },
];

function wire(body: unknown): string {
  return typeof body === "string" ? body : JSON.stringify(body);
}

function response(row: Row): Response {
  return new Response(wire(row.body), { status: row.status, headers: { "content-type": "application/json", ...row.headers } });
}

/** 三扇门：各自拿到同一份响应，交回各自抛的结构化失败。 */
const DOORS: Record<string, (row: Row) => Promise<VendorRequestError>> = {
  "媒体请求 vendorHttp.requestJson": async (row) => {
    vi.stubGlobal("fetch", vi.fn(async () => response(row)));
    return requestJson(vendor, "k", "POST", "https://api.kie.ai/v1/task", {}, {}, { a: 1 }).then(
      () => { throw new Error("expected a failure"); },
      (caught: unknown) => caught as VendorRequestError,
    );
  },
  "模型调用 runtimeVendorError": async (row) =>
    vendorErrorFromRuntimeFacts({ kind: "http", status: row.status, body: wire(row.body), url: "https://relay.example/v1/chat/completions", message: `HTTP ${row.status}` }, "relay")!,
  "素材上传 localAssetFile": async (row) =>
    postWithUploadRetry(async () => response(row), { delayMs: 0 }).then(
      () => { throw new Error("expected a failure"); },
      (caught: unknown) => caught as VendorRequestError,
    ),
};

describe("S4 语料表 · 三扇门同一张归类表", () => {
  for (const [door, run] of Object.entries(DOORS)) {
    for (const row of CORPUS) {
      it(`${door} · #${row.id} ${row.source}`, async () => {
        const failure = await run(row);
        expect(failure).toBeInstanceOf(VendorRequestError);
        if (typeof row.body === "string" && row.body) expect(failure.structured.upstreamMsg).toBe(row.body);
        expect(failure.structured).toMatchObject({ httpStatus: row.status, category: row.category, retryable: row.retryable });
      });
    }
  }

  it("面板 / 画布那一行跟着结构走：余额码的 403 说余额不足，不说 Key 无效；无权访问的 403 仍是 Key / 权限那一类", async () => {
    for (const row of CORPUS.filter((entry) => entry.status === 403)) {
      const failure = vendorErrorFromRuntimeFacts({ kind: "http", status: row.status, body: wire(row.body), url: "", message: "" }, "relay")!;
      const kind = decideProblem(readGenerationFailureEvidence({ message: encodeVendorErrorMessage(failure), locale: "zh-CN" })).kind;
      if (row.category === "balance") expect(kind, `#${row.id}`).toBe("balance");
      else expect(kind, `#${row.id}`).not.toBe("balance");
    }
  });

  it("#15 老项目里存的纯文字「余额不足」（没有结构）仍是余额不足", () => {
    expect(decideProblem(readGenerationFailureEvidence({ message: "生成失败：余额不足，请充值后重试", locale: "zh-CN" })).kind).toBe("balance");
  });

  it("单独的取码：error.type 读得到，非标识形状（中文 / null / 数字）不收；Responses response.error 与 SSE 无状态码协议类型同表归类", () => {
    expect(pickUpstreamType({ error: { type: "payment_required" } })).toBe("payment_required");
    expect(pickUpstreamType({ error: { type: null } })).toBe("");
    expect(pickUpstreamType({ error: { type: "账户余额不够" } })).toBe("");
    expect(pickUpstreamType({ type: "error", error: { type: "billing_error" } })).toBe("billing_error");
    expect(pickUpstreamCode({ error: { code: "403" } })).toBe("");
    expect(pickUpstreamCode({ type: "response.failed", response: { error: { code: "server_error", message: "boom" } } })).toBe("server_error");
    expect(categorizeVendorFailure(undefined, "sse_error", { type: "invalid_request_error" })).toEqual({ category: "input", retryable: false });
    expect(categorizeVendorFailure(undefined, "sse_error", { type: "overloaded_error" })).toEqual({ category: "server", retryable: true });
    expect(categorizeVendorFailure(undefined, "sse_error", { code: "context_length_exceeded", type: "invalid_request_error" })).toEqual({ category: "input", retryable: false });
  });
});

describe("S4 语料表能分辨对错（替身各跑一遍，都必须有红行）", () => {
  const fieldsOf = (body: unknown) => {
    if (typeof body === "string") return { message: body };
    const record = isJsonRecord(body) ? body : {};
    return { code: pickUpstreamCode(record), type: pickUpstreamType(record), message: pickUpstreamMessage(record) };
  };
  const mismatches = (classify: (row: Row) => { category: VendorErrorCategory; retryable: boolean }) =>
    CORPUS.filter((row) => {
      const got = classify(row);
      return got.category !== row.category || got.retryable !== row.retryable;
    }).map((row) => row.id);

  it("改后的归类：全表一行不红", () => {
    expect(mismatches((row) => categorizeVendorFailure(row.status, undefined, fieldsOf(row.body)))).toEqual([]);
  });

  it("「什么都不做」（只按状态码 = 改前）：一族网关的 403 余额码、OpenAI 429 额度用完、500 + 余额码都红", () => {
    expect(mismatches((row) => categorizeVendorFailure(row.status))).toEqual(
      expect.arrayContaining(["1", "2", "3", "3b", "403-balance", "13a", "13a-spend", "14", "billing-hard-limit", "5xx-balance-code", "plain-balance", "credits-exhausted", "insufficient-quota-code"]),
    );
  });

  it("拒绝一切 5xx 会误伤瞬时错误", () => {
    expect(mismatches(row => row.status >= 500
      ? { category: "balance", retryable: false }
      : categorizeVendorFailure(row.status, undefined, fieldsOf(row.body)))).toEqual(expect.arrayContaining(["5xx", "quota-exhausted", "account-quota"]));
  });

  it("「全拦」（4xx 一律当余额）：无权访问、限流、请求错、Key 无效都红", () => {
    const blockAll = (row: Row) => (row.status >= 400 && row.status < 500
      ? { category: "balance" as const, retryable: false }
      : categorizeVendorFailure(row.status, undefined, fieldsOf(row.body)));
    expect(mismatches(blockAll)).toEqual(expect.arrayContaining(["4", "10", "11", "12", "13", "13b", "max_tokens-4719", "max_tokens-weaviate"]));
  });
});
