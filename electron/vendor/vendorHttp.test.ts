import { observeSubmissionHandoffs, outboundRequestWasNeverWritten } from "../outboundDispatchEvidence";
import { submissionFailureOutcome } from "../productionRun/submissionOutbox";
import { withHttpLoopback } from "../capabilityCore/generationProvider.testFixtures";
import { encodeVendorErrorMessage, parseRetryAfterMs } from "../shared/vendorFailure";
import { readGenerationFailureEvidence } from "../shared/generationFailureDetect";
import { decideProblem } from "../shared/observability/errorTaxonomy";
import { bindIdempotencyKey } from "../shared/generationIdempotencyKey";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VendorRequestError, categorizeVendorFailure, requestBinary, requestJson, requestMediaFile, requestMultipart } from "./vendorHttp";
import { PROVIDER_MEDIA_IDLE_TIMEOUT_MS, providerMediaFileRetrievalTotalMs } from "../shared/assets/providerMediaRetrievalBudget";
import type { Vendor } from "../catalog/types";
import { APIMART_CREATE_TASK_ID_PATH } from "../catalog/apimartVendor";
import { profileAcceptanceIdentity } from "../tasks/responseParsing";
import { buildHttpRequest, buildTemplateContext } from "../ai/requestPipeline";

const vendor = { key: "kie", authType: "bearer", baseUrlHint: "https://api.kie.ai" } as unknown as Vendor;

afterEach(() => {
  vi.stubEnv("NOMI_VENDOR_HTTP_TIMEOUT_MS", undefined);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const stubFetch = (impl: () => Promise<Response> | Response) => vi.stubGlobal("fetch", vi.fn(async () => impl()));

/** 线上头值的独立期望：内部键 sha256 十六进制，定长 64。 */
const wire = (key: string) => createHash("sha256").update(key).digest("hex");

describe("paid provider queue eligibility", () => {
  const busy = "concurrent video task limit reached, please retry later (1002)";
  it.each([
    [429, { message: busy }, "provider_busy"],
    [429, { message: "concurrency limit exceeded" }, "provider_busy"],
    [429, { message: "insufficient credits" }, "provider_rejected"],
    [429, { message: "insufficient balance" }, "provider_rejected"],
    [429, { code: "insufficient_quota", message: busy }, "provider_rejected"],
    [429, { message: "too many requests" }, "provider_rejected"],
    [429, { message: busy, task_id: "already-accepted" }, "unknown"],
    [429, { message: busy, data: [{ task_id: "t-1" }] }, "unknown"],
    [429, { message: busy, data: { data: { task_id: "t-nested" } } }, "unknown"],
    [429, { message: busy, data: [{ id: "t-2" }] }, "unknown"],
    [429, { message: busy, data: [null, [{ taskId: "t-3" }]] }, "unknown"],
    [429, { message: busy, data: [{ task_id: " " }] }, "provider_busy"],
    [429, { message: busy, request_id: "trace-only" }, "provider_busy"],
    [504, { message: busy }, "unknown"],
  ] as const)("classifies HTTP %i %j before deciding whether to requeue", async (status, body, outcome) => {
    stubFetch(() => Response.json(body, { status }));
    const error = await requestJson(vendor, "", "POST", "https://x/v1/jobs", {}, {}, {}, undefined, { fetchImpl: fetch })
      .catch(error => error);
    expect(submissionFailureOutcome(error, false)).toBe(outcome);
    expect(submissionFailureOutcome(error, true)).toBe("unknown");
  });

  it("honors a declared acceptance mapping on busy 429", async () => {
    stubFetch(() => Response.json({ message: busy, request_id: "hf-req-1" }, { status: 429 }));
    const error = await requestJson(vendor, "", "POST", "https://x/v1/jobs", {}, {}, {}, undefined, {
      fetchImpl: fetch,
      acceptanceOperation: { response_mapping: { task_id: "request_id" } },
    }).catch(error => error);
    expect(error).toBeInstanceOf(VendorRequestError);
    expect(error).toMatchObject({ providerAnswer: { httpStatus: 429, concurrencyBusy: true, taskIdReturned: true } });
    expect(submissionFailureOutcome(error, false)).toBe("unknown");
  });

  it.each([
    {
      label: "APIMart JSON-encoded data",
      operation: {
        response_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
        provider_meta_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
      },
      payload: {
        message: busy,
        data: JSON.stringify([{ task_id: "accepted-17" }]),
      },
      expectedId: "accepted-17",
      outcome: "unknown",
    },
    {
      label: "provider metadata only",
      operation: {
        provider_meta_mapping: { query_id: "result.handle" },
      },
      payload: {
        message: busy,
        result: JSON.stringify({ handle: "accepted-18" }),
      },
      expectedId: "accepted-18",
      outcome: "unknown",
    },
    {
      label: "numeric provider metadata handle",
      operation: {
        provider_meta_mapping: { query_id: "result.handle" },
      },
      payload: {
        message: busy,
        result: { handle: 123 },
      },
      expectedId: "",
      expectedReturned: true,
      outcome: "unknown",
    },
    {
      label: "Metaso tracing request_id",
      operation: {
        response_mapping: { task_id: "task_id" },
        provider_meta_mapping: { task_id: "task_id" },
      },
      payload: { message: busy, request_id: "trace-only" },
      expectedId: "",
      expectedReturned: false,
      outcome: "provider_busy",
    },
  ])("$label shares acceptance evidence", async ({ operation, payload, expectedId, expectedReturned, outcome }) => {
    expect(profileAcceptanceIdentity(payload, operation, "").taskId).toBe(expectedId);
    stubFetch(() => Response.json(payload, { status: 429 }));
    const error = await requestJson(
      vendor, "", "POST", "https://x/v1/jobs",
      {}, {}, {}, undefined,
      { fetchImpl: fetch, acceptanceOperation: operation },
    ).catch(error => error);
    expect(error).toBeInstanceOf(VendorRequestError);
    expect(error).toMatchObject({
      providerAnswer: {
        httpStatus: 429,
        concurrencyBusy: true,
        taskIdReturned: expectedReturned ?? Boolean(expectedId),
      },
    });
    expect(submissionFailureOutcome(error, false)).toBe(outcome);
    expect(submissionFailureOutcome(error, true)).toBe("unknown");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not misclassify plain-text 429 body as an accepted task id", async () => {
    stubFetch(() => new Response(busy, { status: 429, headers: { "content-type": "text/plain" } }));
    const error = await requestJson(
      vendor, "", "POST", "https://x/v1/jobs",
      {}, {}, {}, undefined,
      { fetchImpl: fetch, acceptanceOperation: { response_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH } } },
    ).catch(error => error);
    expect(error).toBeInstanceOf(VendorRequestError);
    expect(error).toMatchObject({ providerAnswer: { httpStatus: 429, concurrencyBusy: true, taskIdReturned: false } });
    expect(submissionFailureOutcome(error, false)).toBe("provider_busy");
  });

  it("a busy 429 carrying an APIMart task handle cannot authorize another paid POST", async () => {
    stubFetch(() => Response.json({
      message: busy,
      data: [{ task_id: "t-1" }],
    }, { status: 429 }));

    const error = await requestJson(
      vendor, "", "POST", "https://x/v1/jobs",
      {}, {}, {}, undefined, { fetchImpl: fetch },
    ).catch(error => error);

    expect(error).toBeInstanceOf(VendorRequestError);
    expect(error).toMatchObject({
      providerAnswer: {
        httpStatus: 429,
        concurrencyBusy: true,
        taskIdReturned: true,
      },
    });
    expect(submissionFailureOutcome(error, false)).toBe("unknown");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("never replays an unanswered paid POST even with a bound key", async () => {
    stubFetch(() => { throw Object.assign(new Error("headers timeout"), { code: "UND_ERR_HEADERS_TIMEOUT" }); });
    const result = await observeSubmissionHandoffs(undefined, () => requestJson(
      vendor, "", "POST", "https://x/v1/jobs", {}, {}, {}, undefined,
      { fetchImpl: fetch, retryOnIdempotentFailure: true, idempotencyKey: bindIdempotencyKey("fixture") },
    ));
    expect(fetch).toHaveBeenCalledTimes(1);
    if (result.ok) throw new Error("Expected an unanswered POST");
    expect(submissionFailureOutcome(result.error, false)).toBe("unknown");
  });
});

describe("categorizeVendorFailure", () => {
  it("查表不是猜:401→auth/402→balance/429→quota可重试/422→input/503→server可重试", () => {
    expect(categorizeVendorFailure(401)).toEqual({ category: "auth", retryable: false });
    expect(categorizeVendorFailure(402)).toEqual({ category: "balance", retryable: false });
    expect(categorizeVendorFailure(429)).toEqual({ category: "quota", retryable: true });
    expect(categorizeVendorFailure(422)).toEqual({ category: "input", retryable: false });
    expect(categorizeVendorFailure(503)).toEqual({ category: "server", retryable: true });
    expect(categorizeVendorFailure(undefined, 402)).toEqual({ category: "balance", retryable: false });
  });

  it("parses Retry-After (seconds & HTTP-date) and retry-after-ms into providerAnswer", async () => {
    const now = Date.UTC(2026, 11, 23, 12, 0, 0);
    expect(parseRetryAfterMs(new Headers({ "retry-after-ms": "1500" }), now)).toBe(1500);
    expect(parseRetryAfterMs(new Headers({ "Retry-After": "4" }), now)).toBe(4000);
    expect(parseRetryAfterMs(new Headers({ "Retry-After": "Wed, 23 Dec 2026 12:00:05 GMT" }), now)).toBe(5000);
    expect(parseRetryAfterMs(new Headers({ "retry-after-ms": "250", "Retry-After": "9" }), now)).toBe(250);

    const vendor = { key: "metaso", name: "秘塔 AI", enabled: true, createdAt: "", updatedAt: "", baseUrlHint: "https://metaso.cn", authType: "none" as const };
    const busyErr = await requestJson(vendor, "", "POST", "https://metaso.cn/api/minimax/v2/video_generation", {}, {}, {}, undefined, {
      fetchImpl: (async () => Response.json({ code: 1002, message: "rate limit" }, { status: 429, headers: { "retry-after-ms": "1800" } })) as unknown as typeof fetch,
    }).catch((e) => e);
    expect(busyErr).toBeInstanceOf(VendorRequestError);
    expect(busyErr).toMatchObject({ providerAnswer: { httpStatus: 429, concurrencyBusy: true, taskIdReturned: false, retryAfterMs: 1800 } });

    const balanceErr = await requestJson(vendor, "", "POST", "https://metaso.cn/api/minimax/v2/video_generation", {}, {}, {}, undefined, {
      fetchImpl: (async () => Response.json({ code: 1002, message: "余额不足，请充值" }, { status: 429, headers: { "Retry-After": "2" } })) as unknown as typeof fetch,
    }).catch((e) => e);
    expect(balanceErr).toBeInstanceOf(VendorRequestError);
    expect((balanceErr as VendorRequestError).structured).toMatchObject({ category: "balance", retryable: false });
    expect((balanceErr as VendorRequestError).providerAnswer?.concurrencyBusy).toBeUndefined();
  });
});

describe("requestJson 结构化错误(S4-0,修压扁根因)", () => {
  it("付费出口：供应商声明幂等时，写出前失败只用同一幂等键重发一次", async () => {
    const calls: Array<{ headers?: HeadersInit }> = [];
    let attempt = 0;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      calls.push({ headers: init?.headers });
      attempt += 1;
      if (attempt === 1) {
        throw new TypeError("fetch failed", {
          cause: Object.assign(new Error("connect refused"), { syscall: "connect", code: "ECONNREFUSED" }),
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }));

    await expect(requestJson(
      vendor,
      "k",
      "POST",
      "https://x/v1/jobs",
      {},
      {},
      { prompt: "hi" },
      undefined,
      { retryOnNotWritten: true, idempotencyKey: "same-key" },
    )).resolves.toEqual({ ok: true });
    expect(calls).toHaveLength(2);
    expect(calls.every(({ headers }) => new Headers(headers).get("Idempotency-Key") === wire("same-key"))).toBe(true);
  });

  it("付费出口：写出后断开即使允许重发也只保留结果未知的一笔", async () => {
    const fetchSpy = vi.fn(async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("{"));
        controller.error(new TypeError("terminated", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) }));
      },
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);

    const error = await requestJson(
      vendor,
      "k",
      "POST",
      "https://x/v1/jobs",
      {},
      {},
      { prompt: "hi" },
      undefined,
      { retryOnNotWritten: true, idempotencyKey: "same-key" },
    ).catch((caught) => caught);
    expect(error).toBeInstanceOf(VendorRequestError);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("HTTP 200 + 逻辑错误信封(kie 风格)→ VendorRequestError 带 logicalCode/category", async () => {
    stubFetch(() => new Response(JSON.stringify({ code: 402, msg: "余额不足" }), { status: 200 }));
    const error = await requestJson(vendor, "k", "POST", "https://api.kie.ai/v1/task", {}, {}, { a: 1 }).catch((e) => e);
    assert(error instanceof VendorRequestError);
    expect(error.structured).toMatchObject({ vendorKey: "kie", logicalCode: 402, category: "balance", retryable: false, upstreamMsg: "余额不足" });
    expect(error.structured.httpStatus).toBeUndefined();
  });

  it("真 HTTP 429 → quota 可重试,message 保留旧格式(下游正则过渡期不破)", async () => {
    stubFetch(() => new Response(JSON.stringify({ message: "rate limited" }), { status: 429 }));
    const error = await requestJson(vendor, "k", "POST", "https://x", {}, {}, {}).catch((e) => e);
    assert(error instanceof VendorRequestError);
    expect(error.structured).toMatchObject({ httpStatus: 429, category: "quota", retryable: true });
    expect(String(error.message)).toContain("Provider request failed (HTTP 429)");
  });

  it("魔搭风格复数 errors 信封(HTTP 400)→ 提取真实原因,不再压成「(no detail from provider)」", async () => {
    stubFetch(() => new Response(JSON.stringify({ errors: { message: "size must be pixels like 1024x1024" } }), { status: 400 }));
    const error = await requestJson(vendor, "k", "POST", "https://api-inference.modelscope.cn/v1/images/generations", {}, {}, {}).catch((e) => e);
    assert(error instanceof VendorRequestError);
    expect(error.structured).toMatchObject({ httpStatus: 400, category: "input", retryable: false });
    expect(error.structured.upstreamMsg).toBe("size must be pixels like 1024x1024");
    expect(String(error.message)).not.toContain("no detail from provider");
  });

  it("上游原话超过 256 字：截在 256 字以内并带「…」如实说明被截了，全文仍在 message 里", async () => {
    const said = `${"The request body could not be parsed. ".repeat(9)}END`;
    stubFetch(() => new Response(JSON.stringify({ error: { message: said } }), { status: 400 }));
    const error = await requestJson(vendor, "k", "POST", "https://x", {}, {}, {}).catch((e) => e);
    assert(error instanceof VendorRequestError);
    expect(error.structured.upstreamMsg).toHaveLength(256);
    expect(error.structured.upstreamMsg?.endsWith("…")).toBe(true);
    expect(String(error.message)).toContain(said);
  });

  it("上游原话正好 256 字：原样带过去，不加「…」", async () => {
    const said = "Bad request, please check it. ".repeat(9).slice(0, 256);
    stubFetch(() => new Response(JSON.stringify({ error: { message: said } }), { status: 400 }));
    const error = await requestJson(vendor, "k", "POST", "https://x", {}, {}, {}).catch((e) => e);
    assert(error instanceof VendorRequestError);
    expect(error.structured.upstreamMsg).toBe(said);
  });

  // 上游自己给的错误码是它说的**原因**；400 只说「请求有问题」。码不带过去，渲染层就只剩状态码可猜——
  // 「模型已下线」被说成「参数不被接受」正是这么来的（2026-09-29 走查）。
  it.each([
    ["OpenAI / new-api 信封 { error: { code } }", { error: { message: "This model has been deprecated and is no longer available.", code: "model_not_found" } }, "model_not_found"],
    ["顶层字符串码 { code }", { code: "model_not_found", message: "no available channel" }, "model_not_found"],
    ["没有码就不写这个字段", { error: { message: "Bad Request" } }, undefined],
    ["纯数字业务码不是标识码（走 logicalCode）", { code: 1004, msg: "x" }, undefined],
    ["形状不对的码不收（防把一句话当码）", { error: { message: "x", code: "this is a sentence, not an identifier" } }, undefined],
  ])("structured.upstreamCode — %s", async (_label, body, expected) => {
    stubFetch(() => new Response(JSON.stringify(body), { status: 400 }));
    const error = await requestJson(vendor, "k", "POST", "https://api.kie.ai/v1/images/generations", {}, {}, {}).catch((e) => e);
    assert(error instanceof VendorRequestError);
    expect(error.structured.upstreamCode).toBe(expected);
    expect(error.structured.category).toBe("input");
  });

  it("redacts the exact opaque API credential from upstream message, structured detail, and encoded result", async () => {
    const secret = "opaqueCredentialValue987654";
    stubFetch(() => new Response(JSON.stringify({ message: `invalid credential ${secret}` }), { status: 400 }));

    const error = await requestJson(
      vendor,
      secret,
      "POST",
      "https://api.kie.ai/v1/task",
      { Authorization: `Bearer ${secret}` },
      {},
      {},
    ).catch((e) => e);

    assert(error instanceof VendorRequestError);
    expect(error.structured).toMatchObject({ httpStatus: 400, category: "input" });
    expect(`${error.message}${JSON.stringify(error.structured)}`).not.toContain(secret);
  });

  it("redacts an opaque custom auth header value echoed by an upstream 400 detail", async () => {
    const customHeaderSecret = "opaqueCustomHeaderValue987654";
    stubFetch(() => new Response(JSON.stringify({ errors: { detail: `bad x-workspace-auth ${customHeaderSecret}` } }), { status: 400 }));

    const error = await requestJson(
      { ...vendor, authType: "none" } as Vendor,
      "",
      "POST",
      "https://api.kie.ai/v1/task",
      { "X-Workspace-Auth": customHeaderSecret, "Content-Type": "application/json" },
      {},
      {},
    ).catch((e) => e);

    assert(error instanceof VendorRequestError);
    expect(`${error.message}${JSON.stringify(error.structured)}`).not.toContain(customHeaderSecret);
  });

  it("redacts arbitrary gateway header values and encoded variants while preserving public header detail", async () => {
    const workspaceSecret = "SENTINEL-CUSTOM-HEADER-SECRET";
    const randomNameSecret = "opaque+Credential/Value=987654%";
    const encodedRandomSecret = encodeURIComponent(randomNameSecret);
    stubFetch(() => new Response(JSON.stringify({
      message: `ordinary-validation-marker content-type=application/json workspace=${workspaceSecret} random=${encodedRandomSecret}`,
    }), { status: 500 }));

    const built = buildHttpRequest({
      baseUrl: "https://api.kie.ai",
      authType: "none",
      apiKey: "",
      context: buildTemplateContext({ request: {}, params: {}, model: {}, modelKey: "m", apiKey: "" }),
      operation: { method: "POST", path: "/v1/task", body: {} },
      extraHeaders: {
        "X-Workspace": workspaceSecret,
        "X-Random-Gateway-Field": randomNameSecret,
      },
    });

    const error = await requestJson(
      { ...vendor, authType: "none" } as Vendor,
      "",
      built.method,
      built.url,
      built.headers,
      built.query,
      built.body,
    ).catch((caught) => caught);

    assert(error instanceof VendorRequestError);
    const exposed = `${error.message}${JSON.stringify(error.structured)}`;
    expect(exposed).toContain("ordinary-validation-marker");
    expect(exposed).toContain("content-type=application/json");
    for (const secret of [workspaceSecret, randomNameSecret, encodedRandomSecret]) expect(exposed).not.toContain(secret);
  });

  it("redacts the actual query-auth value echoed by an upstream 500 message", async () => {
    const querySecret = "opaqueQueryCredentialValue987654";
    stubFetch(() => new Response(JSON.stringify({ message: `query api_key=${querySecret}` }), { status: 500 }));

    const error = await requestJson(
      { ...vendor, authType: "query", authQueryParam: "api_key" } as Vendor,
      querySecret,
      "GET",
      "https://api.kie.ai/v1/task",
      {},
      {},
      null,
    ).catch((e) => e);

    assert(error instanceof VendorRequestError);
    expect(error.structured).toMatchObject({ httpStatus: 500, category: "server" });
    expect(`${error.message}${JSON.stringify(error.structured)}`).not.toContain(querySecret);
  });

  it("redacts encoded outbound query credentials without deleting ordinary upstream detail", async () => {
    const secret = "opaque+Credential/Value=987654%";
    const encoded = encodeURIComponent(secret);
    const wireEncoded = new URLSearchParams({ api_key: secret }).toString().slice("api_key=".length);
    const doubleEncoded = encodeURIComponent(wireEncoded);
    stubFetch(() => new Response(JSON.stringify({
      message: `ordinary-validation-marker rejected ${encoded} ${wireEncoded} ${doubleEncoded}`,
    }), { status: 500 }));

    const error = await requestJson(
      { ...vendor, authType: "query", authQueryParam: "api_key" } as Vendor,
      secret,
      "GET",
      "https://api.kie.ai/v1/task",
      {},
      {},
      null,
    ).catch((e) => e);

    assert(error instanceof VendorRequestError);
    const exposed = `${error.message}${JSON.stringify(error.structured)}`;
    expect(exposed).toContain("ordinary-validation-marker");
    for (const variant of [secret, encoded, wireEncoded, doubleEncoded]) {
      expect(exposed).not.toContain(variant);
    }
  });

  it.each([true, false])("carries dispatch evidence through IPC, neverSent=%s", async neverSent => {
    const cause = neverSent
      ? Object.assign(new Error("connect refused"), { syscall: "connect", code: "ECONNREFUSED" })
      : Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
    stubFetch(() => Promise.reject(new TypeError("fetch failed", { cause })));
    const error = await requestJson(vendor, "k", "POST", "https://x", {}, {}, {}, undefined, { paidSubmit: true }).catch(e => e);
    assert(error instanceof VendorRequestError);
    expect(error.structured.neverSent).toBe(neverSent);
    const message = encodeVendorErrorMessage(error);
    const decision = decideProblem(readGenerationFailureEvidence({ message, locale: "en" }));
    expect(decision).toMatchObject(neverSent
      ? { kind: "submission-not-sent", primary: "retry" }
      : { kind: "submission-unknown", primary: "release-regenerate" });
  });

  it("does not turn a POST status query into an unknown paid submission", async () => {
    stubFetch(() => Promise.reject(new TypeError("fetch failed")));
    const error = await requestJson(vendor, "k", "POST", "https://x", {}, {}, {}, undefined, { paidSubmit: false }).catch(e => e);
    assert(error instanceof VendorRequestError);
    const message = encodeVendorErrorMessage(error);
    expect(decideProblem(readGenerationFailureEvidence({ message, locale: "en" })).kind).toBe("no-complete-reply");
  });

  it("网络层抛错 → category network 可重试", async () => {
    stubFetch(() => Promise.reject(new TypeError("fetch failed")));
    const error = await requestJson(vendor, "k", "GET", "https://x", {}, {}, null).catch((e) => e);
    assert(error instanceof VendorRequestError);
    expect(error.structured).toMatchObject({ category: "network", retryable: true, upstreamMsg: "fetch failed" });
  });

  it("网络连接失败保留底层原因，并在截断前移除密钥与URL鉴权", async () => {
    const key = "SYNTHETIC_VENDOR_NETWORK_KEY";
    stubFetch(() => Promise.reject(new TypeError("fetch failed", { cause: Object.assign(new Error(
      `Connect Timeout Error (10000ms) at https://user:pass@fixture.invalid/v1?token=UNKNOWN_QUERY_SECRET ${key}`,
    ), { code: "UND_ERR_CONNECT_TIMEOUT" }) })));
    const error = await requestJson(vendor, key, "POST", "https://fixture.invalid/v1", {}, {}, {}).catch((e) => e);
    assert(error instanceof VendorRequestError);
    expect(error.structured).toMatchObject({ category: "network", retryable: true });
    expect(error.structured.upstreamMsg).toContain("UND_ERR_CONNECT_TIMEOUT");
    expect(error.structured.upstreamMsg).toContain("10000ms");
    expect(JSON.stringify(error.structured)).not.toMatch(/SYNTHETIC_|user:pass|UNKNOWN_QUERY_SECRET/);
  });

  it("响应流断开也使用同一底层网络原因，不丢掉socket code", async () => {
    stubFetch(() => new Response(new ReadableStream({ start(controller) {
      controller.error(new TypeError("terminated", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) }));
    } })));
    const error = await requestJson(vendor, "k", "GET", "https://fixture.invalid/v1", {}, {}, null).catch((e) => e);
    assert(error instanceof VendorRequestError);
    expect(error.structured).toMatchObject({ category: "network", retryable: true });
    expect(error.structured.upstreamMsg).toContain("UND_ERR_SOCKET");
    expect(error.structured.upstreamMsg).toContain("other side closed");
  });

  it("网络诊断URL不保留请求地址内的userinfo、query或fragment", async () => {
    stubFetch(() => Promise.reject(new TypeError("fetch failed")));
    const error = await requestJson(vendor, "k", "GET", "https://user:pass@fixture.invalid/v1?token=UNKNOWN_TOKEN#private", {}, {}, null).catch((e) => e);
    assert(error instanceof VendorRequestError);
    expect(error.structured.url).toBe("https://fixture.invalid/v1");
    expect(`${error.message}${JSON.stringify(error.structured)}`).not.toMatch(/user:pass|UNKNOWN_TOKEN|#private/);
  });

  it("调用方取消请求 → 原样抛出取消原因，不伪装成可重试的网络超时", async () => {
    const controller = new AbortController();
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    })));
    const pending = requestJson(vendor, "k", "GET", "https://x", {}, {}, null, controller.signal);

    controller.abort(new Error("cancel vendor request"));

    await expect(pending).rejects.toThrow("cancel vendor request");
    await expect(pending).rejects.not.toBeInstanceOf(VendorRequestError);
  });

  // 出站授权（凭据绑定）是一段 await，取消可以落在里面（requestJson 同步段跑到这段 await 就交还，
  // 紧接着 abort 就落在窗口里）。这条钉的是钱：
  // 授权期间取消 → 付费请求**一次都没发出去**，而且抛的是调用方给的取消原因，不是伪装的网络超时。
  it("授权期间取消 → 原样抛取消原因，且付费请求从未发出", async () => {
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);

    const controller = new AbortController();
    const pending = requestJson(vendor, "k", "GET", "https://x", {}, {}, null, controller.signal);
    controller.abort(new Error("cancel during authorization"));

    await expect(pending).rejects.toThrow("cancel during authorization");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("成功路径原样回 JSON", async () => {
    stubFetch(() => new Response(JSON.stringify({ ok: 1 }), { status: 200 }));
    await expect(requestJson(vendor, "k", "GET", "https://x", {}, {}, null)).resolves.toEqual({ ok: 1 });
  });

  it("普通 API 响应超过共享上限时稳定失败，不泄露响应 body", async () => {
    const sentinel = "SIGNED_URL_SECRET_SENTINEL";
    stubFetch(() => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`{"value":"${sentinel}${"x".repeat(200)}"}`));
        controller.close();
      },
    }), { status: 200 }));
    const error = await requestJson(vendor, "k", "GET", "https://x", {}, {}, null, undefined, { maxResponseBytes: 32 })
      .catch((caught) => caught);
    assert(error instanceof VendorRequestError);
    expect(error.structured).toMatchObject({ category: "network", retryable: false, upstreamMsg: "Provider response exceeded the safe size limit" });
    expect(`${error.message}${JSON.stringify(error.structured)}`).not.toContain(sentinel);
  });

  it("maps a bounded response-body deadline to the stable timeout category and reason", async () => {
    vi.useFakeTimers(); vi.stubEnv("NOMI_VENDOR_HTTP_TIMEOUT_MS", "10");
    stubFetch(() => new Response(new ReadableStream({ pull: () => new Promise(() => {}) })));
    const pending = requestJson(vendor, "k", "GET", "https://x", {}, {}, null).catch((caught) => caught);
    await vi.advanceTimersByTimeAsync(11);
    const error = await pending;
    assert(error instanceof VendorRequestError);
    expect(error.structured).toMatchObject({
      category: "timeout", retryable: true, reasonCode: "response_timeout",
      upstreamMsg: "读取响应超时（0s）",
    });
  });

  it("请求头含非法字符(密钥混中文)→ 发送前拦截为 auth 不可重试,根本不发 fetch(治 ByteString 误判网络)", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const error = await requestJson(
      vendor,
      "k",
      "POST",
      "https://api.kie.ai/api/v1/jobs/createTask",
      { Authorization: "Bearer 衣abc", "Content-Type": "application/json" },
      {},
      { a: 1 },
    ).catch((e) => e);
    assert(error instanceof VendorRequestError);
    expect(error.structured).toMatchObject({ category: "auth", retryable: false });
    expect(error.structured.upstreamMsg).toContain("API 密钥含非法字符");
    expect(fetchSpy).not.toHaveBeenCalled(); // 不再让 fetch 抛 ByteString → 不会被误判成网络超时
  });

  it("非鉴权头含非法字符 → input 类(不归咎密钥)", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const error = await requestJson(vendor, "k", "POST", "https://x", { "X-Note": "标题" }, {}, { a: 1 }).catch((e) => e);
    assert(error instanceof VendorRequestError);
    expect(error.structured).toMatchObject({ category: "input", retryable: false });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("requestBinary shared vendor transport", () => {
  it("preserves binary bytes and response content type", async () => {
    const bytes = Buffer.from([0, 255, 1, 254]);
    stubFetch(() => new Response(bytes, { status: 200, headers: { "content-type": "audio/mpeg" } }));

    await expect(requestBinary(vendor, "k", "POST", "https://x", {}, {}, { input: "hi" })).resolves.toEqual({
      bytes,
      contentType: "audio/mpeg",
    });
  });

  it("keeps JSON logical errors structured and redacted on a byte-declared endpoint", async () => {
    const secret = "binaryEndpointCredential987654";
    stubFetch(() => new Response(JSON.stringify({ code: 402, message: `balance empty ${secret}` }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }));

    const error = await requestBinary(
      vendor,
      secret,
      "POST",
      "https://x",
      { Authorization: `Bearer ${secret}` },
      {},
      { input: "hi" },
    ).catch((caught) => caught);

    assert(error instanceof VendorRequestError);
    expect(error.structured).toMatchObject({ logicalCode: 402, category: "balance", retryable: false });
    expect(`${error.message}${JSON.stringify(error.structured)}`).not.toContain(secret);
  });
});

// 文件响应（鉴权视频字节）拿到响应头之后的时限：整次请求的 120s 总定时器不再盖住下载，换成取回预算那一份数字
// （空闲时限 + 按声明大小放宽的总上限）。JSON / 二进制响应的行为不变，下面两条配对钉住这个边界。
describe("requestMediaFile: the transfer after the response headers", () => {
  const controlled = () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start(c) { stream = c; } });
    // 读的一方已经放弃（被 abort 取消）后，上游再写就是「写进已关的流」——和真 socket 一样静默丢弃。
    const quietly = (write: () => void) => { try { write(); } catch { /* the reader cancelled */ } };
    return { body, push: () => quietly(() => stream.enqueue(new Uint8Array(1))), close: () => quietly(() => stream.close()) };
  };
  /** 和真消费方一样：每收一块报一次进度，被 abort 就立刻结束。 */
  const drain = (response: Response, signal: AbortSignal, progress: () => void) => new Promise<number>((resolve, reject) => {
    const reader = response.body!.getReader();
    let total = 0;
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    void (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return resolve(total);
        total += value.length;
        progress();
      }
    })().catch(reject);
  });
  const fileRequest = () => requestMediaFile({ vendor, apiKey: "k", url: "https://x/content", headers: {}, query: {}, consume: drain });
  const track = (promise: Promise<unknown>) => {
    const state: { settled: boolean; value?: unknown; error?: unknown } = { settled: false };
    promise.then((value) => { state.settled = true; state.value = value; }, (error) => { state.settled = true; state.error = error; });
    return state;
  };

  it("一直在走的下载不被整次请求的总超时掐断，同样节奏的 JSON 响应照旧被它掐断", async () => {
    vi.useFakeTimers(); vi.stubEnv("NOMI_VENDOR_HTTP_TIMEOUT_MS", "100");
    const file = controlled();
    stubFetch(() => new Response(file.body, { status: 200, headers: { "content-type": "video/mp4" } }));
    const download = track(fileRequest());
    await vi.advanceTimersByTimeAsync(0);
    for (let chunk = 0; chunk < 5; chunk += 1) { file.push(); await vi.advanceTimersByTimeAsync(40); } // 200ms，两倍于总超时
    expect(download.settled).toBe(false);
    file.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(download).toMatchObject({ settled: true, value: 5 });

    const json = controlled();
    stubFetch(() => new Response(json.body, { status: 200 }));
    const read = track(requestJson(vendor, "k", "GET", "https://x", {}, {}, null));
    await vi.advanceTimersByTimeAsync(0);
    for (let chunk = 0; chunk < 5; chunk += 1) { json.push(); await vi.advanceTimersByTimeAsync(40); }
    expect(read.settled).toBe(true);
    assert(read.error instanceof VendorRequestError);
    expect(read.error.structured).toMatchObject({ category: "timeout", retryable: true, reasonCode: "response_timeout" });
  });

  it("线路断了（连续没有字节）按取回预算的空闲时限放弃，不等总上限；错误和别的超时同一个类别", async () => {
    vi.useFakeTimers();
    const file = controlled();
    stubFetch(() => new Response(file.body, { status: 200, headers: { "content-type": "video/mp4" } }));
    const download = track(fileRequest());
    await vi.advanceTimersByTimeAsync(0);
    file.push();
    await vi.advanceTimersByTimeAsync(PROVIDER_MEDIA_IDLE_TIMEOUT_MS - 1);
    expect(download.settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(download.settled).toBe(true);
    assert(download.error instanceof VendorRequestError);
    expect(download.error.structured).toMatchObject({ category: "timeout", retryable: true, reasonCode: "response_timeout", upstreamMsg: "下载停滞（30s 没有收到数据）" });
  });

  it("线路活着但太慢：总上限按响应头声明的大小算，从拿到响应头起，数字读取回预算", async () => {
    vi.useFakeTimers();
    const file = controlled();
    stubFetch(() => new Response(file.body, { status: 200, headers: { "content-type": "video/mp4", "content-length": "1024" } }));
    const download = track(fileRequest());
    await vi.advanceTimersByTimeAsync(0);
    const total = providerMediaFileRetrievalTotalMs(1024);
    let elapsed = 0;
    const step = PROVIDER_MEDIA_IDLE_TIMEOUT_MS - 10_000; // 每一步都有字节：空闲时限一直不到点
    while (elapsed + step < total - 1) { file.push(); await vi.advanceTimersByTimeAsync(step); elapsed += step; }
    file.push();
    await vi.advanceTimersByTimeAsync(total - elapsed - 1);
    expect(download.settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(download.settled).toBe(true);
    assert(download.error instanceof VendorRequestError);
    expect(download.error.structured).toMatchObject({ category: "timeout", reasonCode: "response_timeout", upstreamMsg: "下载超过时限（60s）" });
  });

  it("调用方取消优先于我们自己的时限：原样抛出取消原因", async () => {
    vi.useFakeTimers();
    const file = controlled();
    stubFetch(() => new Response(file.body, { status: 200, headers: { "content-type": "video/mp4" } }));
    const caller = new AbortController();
    const download = track(requestMediaFile({ vendor, apiKey: "k", url: "https://x/content", headers: {}, query: {}, signal: caller.signal, consume: drain }));
    await vi.advanceTimersByTimeAsync(0);
    caller.abort(new Error("Cancelled by creator"));
    await vi.advanceTimersByTimeAsync(0);
    expect(download.settled).toBe(true);
    expect(String((download.error as Error).message)).toBe("Cancelled by creator");
  });
});

describe("bound create retries", () => {
  const bound = { idempotencyKey: bindIdempotencyKey("one-key"), retryOnIdempotentFailure: true, fetchImpl: fetch } as const;
  const local = { ...vendor, key: "fixture", authType: "none" as const };
  it("requires a branded key to enable replay", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ ok: true }));
    const send = (options: import("./vendorHttp").VendorRequestOptions) =>
      requestJson(local, "", "POST", "https://example.invalid/jobs", {}, {}, {}, undefined, { ...options, fetchImpl });
    // @ts-expect-error Replay requires a key even when the request was never written.
    await expect(send({ retryOnIdempotentFailure: true, retryOnNotWritten: true })).rejects.toThrow("non-empty bound idempotency key");
    const raw: string = " ";
    // @ts-expect-error Plain strings must cross the binding boundary before replay.
    await expect(send({ retryOnIdempotentFailure: true, idempotencyKey: raw })).rejects.toThrow("non-empty bound idempotency key");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([undefined, "", "   ", "one\r\ntwo", "one\n", "\rkey", 42])("rejects invalid replay identity %j before fetch", async idempotencyKey => {
    const fetchImpl = vi.fn(async () => Response.json({ ok: true }));
    // @ts-expect-error Untrusted runtime input cannot be used as a bound key.
    await expect(requestJson(local, "", "POST", "https://example.invalid/jobs", {}, {}, {}, undefined, { ...bound, fetchImpl, idempotencyKey }))
      .rejects.toThrow(/fixture POST .*jobs.*(?:non-empty bound idempotency key|invalid header characters)/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(["disconnect", "timeout", "body timeout"])("replays identical bytes after %s", async (failure) => {
    vi.stubEnv("NOMI_VENDOR_HTTP_TIMEOUT_MS", "300");
    await withHttpLoopback((response, attempt) => {
      if (attempt > 1) response.end('{"ok":true}');
      else if (failure === "disconnect") response.destroy();
      else if (failure === "body timeout") response.write("{");
    }, async (url, calls) => {
      await expect(requestJson(local, "", "POST", url, {}, {}, { prompt: "细雨" }, undefined, bound)).resolves.toEqual({ ok: true });
      expect(calls).toHaveLength(2);
      expect(calls[0]).toMatchObject({ headers: { "idempotency-key": wire("one-key") }, body: '{"prompt":"细雨"}' });
      expect(calls[1]).toEqual(calls[0]);
    });
  });

  it("sends only the bound identity when a custom header already exists with different casing", async () => {
    await withHttpLoopback(response => response.end("{}"), async (url, calls) => {
      await requestJson(local, "", "POST", url, { "x-identity": "stale" }, {}, {}, undefined, {
        ...bound, idempotencyDeclaration: { header: "X-Identity" }, idempotencyKey: bindIdempotencyKey("  paid  "),
      });
      expect(calls).toMatchObject([{ headers: { "x-identity": wire("paid") } }]);
    });
  });

  it("sends a fixed-length wire key even when the internal identity is far over 128 characters", async () => {
    const long = `generation:run-${"a".repeat(36)}:generation-run-${"a".repeat(36)}-${"b".repeat(16)}:${"c".repeat(64)}:attempt-1`;
    expect(long.length).toBeGreaterThan(128);
    await withHttpLoopback(response => response.end("{}"), async (url, calls) => {
      for (let i = 0; i < 2; i++) {
        await requestJson(local, "", "POST", url, {}, {}, {}, undefined, { ...bound, idempotencyKey: bindIdempotencyKey(long) });
      }
      const sent = calls.map(call => call.headers["idempotency-key"]);
      expect(sent).toEqual([wire(long), wire(long)]);
      expect(String(sent[0])).toHaveLength(64);
    });
  });

  it("stops on HTTP conflict even if its envelope suggests a transient failure", async () => {
    await withHttpLoopback(response => response.writeHead(409).end('{"error":{"type":"server_error"}}'), async (url, calls) => {
      await expect(requestJson(local, "", "POST", url, {}, {}, {}, undefined, bound)).rejects.toMatchObject({
        name: "VendorRequestError", structured: { httpStatus: 409, retryable: false },
      });
      expect(calls).toMatchObject([{ headers: { "idempotency-key": wire("one-key") } }]);
    });
  });

  it("keeps ordinary requests single-shot and free of a key header", async () => {
    await withHttpLoopback(response => response.destroy(), async (url, calls) => {
      await expect(requestJson(local, "", "POST", url, {}, {}, {}, undefined, { fetchImpl: fetch, idempotencyKey: "unused" }))
        .rejects.toBeInstanceOf(VendorRequestError);
      expect(calls).toHaveLength(1);
      expect(calls[0].headers).not.toHaveProperty("idempotency-key");
    });
  });

  it("replays a multipart create with the original boundary and body", async () => {
    const form = new FormData();
    form.append("prompt", "morning");
    await withHttpLoopback((response, attempt) => {
      if (attempt === 1) response.destroy();
      else response.end("{}");
    }, async (url, calls) => {
      await requestMultipart(local, "", url, {}, {}, form, undefined, bound);
      expect(calls).toHaveLength(2);
      expect(calls[0].headers["content-type"]).toContain("multipart/form-data; boundary=");
      expect(calls[0].body).toContain("morning");
      expect(calls[1]).toEqual(calls[0]);
    });
  });

  it("preserves the caller cancellation and never retries it", async () => {
    const controller = new AbortController();
    const reason = new Error("socket hang up");
    const fetchImpl = vi.fn(async () => { controller.abort(reason); throw reason; });
    await expect(requestJson(local, "", "POST", "https://example.invalid", {}, {}, {}, controller.signal, { ...bound, fetchImpl }))
      .rejects.toBe(reason);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each([["POST", 2], ["GET", 1], ["HEAD", 1]] as const)(
    "bounds retries for %s", async (method, count) => {
      const fetchImpl = vi.fn(async () => { throw Object.assign(new Error("closed"), { code: "ECONNRESET" }); });
      await expect(requestJson(local, "", method, "https://example.invalid", {}, {}, {}, undefined, { ...bound, fetchImpl }))
        .rejects.toBeInstanceOf(VendorRequestError);
      expect(fetchImpl).toHaveBeenCalledTimes(count);
    },
  );

  it("requires every retry attempt to prove neverSent before marking a failed submission unsent", async () => {
    const refused = () => new TypeError("fetch failed", {
      cause: Object.assign(new Error("connect refused"), { syscall: "connect", code: "ECONNREFUSED" }),
    });
    const reset = () => new TypeError("fetch failed", {
      cause: Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }),
    });
    const mixedFetch = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(reset())
      .mockRejectedValueOnce(refused());
    const mixedError = await requestJson(local, "", "POST", "https://example.invalid/jobs", {}, {}, {}, undefined, {
      ...bound, paidSubmit: true, fetchImpl: mixedFetch,
    }).catch((e: unknown) => e);
    expect(mixedFetch).toHaveBeenCalledTimes(2);
    assert(mixedError instanceof VendorRequestError);
    expect(mixedError.structured.neverSent).toBe(false);
    expect(outboundRequestWasNeverWritten(mixedError)).toBe(false);
    expect(decideProblem(readGenerationFailureEvidence({
      message: encodeVendorErrorMessage(mixedError),
      locale: "en",
    }))).toMatchObject({ kind: "submission-unknown", primary: "release-regenerate" });

    const refusedFetch = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(refused())
      .mockRejectedValueOnce(refused());
    const refusedError = await requestJson(local, "", "POST", "https://example.invalid/jobs", {}, {}, {}, undefined, {
      ...bound, paidSubmit: true, fetchImpl: refusedFetch,
    }).catch((e: unknown) => e);
    expect(refusedFetch).toHaveBeenCalledTimes(2);
    assert(refusedError instanceof VendorRequestError);
    expect(refusedError.structured.neverSent).toBe(true);
    expect(outboundRequestWasNeverWritten(refusedError)).toBe(true);
    expect(decideProblem(readGenerationFailureEvidence({
      message: encodeVendorErrorMessage(refusedError),
      locale: "en",
    }))).toMatchObject({ kind: "submission-not-sent", primary: "retry" });
  });
});
