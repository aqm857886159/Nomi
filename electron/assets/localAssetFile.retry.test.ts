import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import { zhGenerationCommon } from "../../src/i18n/locales/generationCommon";
import { postWithUploadRetry } from "./localAssetFile";
import { VendorRequestError } from "../vendor/vendorHttp";

vi.mock("node:timers/promises", async (original) => {
  const timers = await original<typeof import("node:timers/promises")>();
  return { ...timers, setTimeout: vi.fn(timers.setTimeout) };
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
function textResponse(status: number, body: string): Response {
  return new Response(body, { status, headers: { "content-type": "application/xml" } });
}

const NO_DELAY = { delayMs: 0 };

describe("postWithUploadRetry — 资产上传瞬态有界重试", () => {
  it("一次成功直接返回，不重试", async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, { url: "https://cdn/x.png" }));
    const result = await postWithUploadRetry(doFetch, NO_DELAY);
    expect(result).toEqual({ url: "https://cdn/x.png" });
    expect(doFetch).toHaveBeenCalledTimes(1);
  });

  it("连接级瞬态错误（代理 127.0.0.1 reset）后重试成功", async () => {
    let n = 0;
    const doFetch = vi.fn(async () => {
      n += 1;
      if (n < 3) {
        const err = new Error("fetch failed");
        (err as { cause?: unknown }).cause = { code: "ECONNRESET", message: "connect ECONNRESET 127.0.0.1:7897" };
        throw err;
      }
      return jsonResponse(200, { url: "https://cdn/ok.png" });
    });
    const result = await postWithUploadRetry(doFetch, NO_DELAY);
    expect(result).toEqual({ url: "https://cdn/ok.png" });
    expect(doFetch).toHaveBeenCalledTimes(3);
  });

  it("5xx 可重试，最终成功", async () => {
    let n = 0;
    const doFetch = vi.fn(async () => (++n < 2 ? jsonResponse(502, { error: "bad gateway" }) : jsonResponse(200, { url: "https://cdn/y.png" })));
    const result = await postWithUploadRetry(doFetch, NO_DELAY);
    expect(result).toEqual({ url: "https://cdn/y.png" });
    expect(doFetch).toHaveBeenCalledTimes(2);
  });

  it("429 可重试", async () => {
    let n = 0;
    const doFetch = vi.fn(async () => (++n < 2 ? jsonResponse(429, { message: "rate limited" }) : jsonResponse(200, { url: "https://cdn/z.png" })));
    await postWithUploadRetry(doFetch, NO_DELAY);
    expect(doFetch).toHaveBeenCalledTimes(2);
  });

  it("4xx（鉴权/请求错）立即抛，绝不重试", async () => {
    const doFetch = vi.fn(async () => jsonResponse(401, { message: "unauthorized" }));
    await expect(postWithUploadRetry(doFetch, NO_DELAY)).rejects.toThrow(/HTTP 401/);
    expect(doFetch).toHaveBeenCalledTimes(1);
  });

  it("400 不重试", async () => {
    const doFetch = vi.fn(async () => jsonResponse(400, { message: "bad request" }));
    await expect(postWithUploadRetry(doFetch, NO_DELAY)).rejects.toThrow(/HTTP 400/);
    expect(doFetch).toHaveBeenCalledTimes(1);
  });

  it("保留签名对象存储 XML 的短错误码/消息", async () => {
    const doFetch = vi.fn(async () => textResponse(400, '<?xml version="1.0"?><Error><Code>EntityTooSmall</Code><Message>minimum allowed size</Message><RequestId>secret-ish</RequestId></Error>'));
    await expect(postWithUploadRetry(doFetch, NO_DELAY)).rejects.toThrow(/HTTP 400.*EntityTooSmall: minimum allowed size/);
    await expect(postWithUploadRetry(doFetch, NO_DELAY)).rejects.not.toThrow(/RequestId/);
  });

  // S4：上传这扇门和媒体请求、模型调用同一张归类表——上游自己说「钱不够」就是 balance、不重试，不看状态码猜。
  it("失败是结构化的 VendorRequestError：保留上游原话、状态码、上游码与类别，不带 providerAnswer", async () => {
    const doFetch = vi.fn(async () => jsonResponse(403, { error: { message: "用户额度不足", type: "new_api_error", code: "insufficient_user_quota" } }));
    const error = await postWithUploadRetry(doFetch, NO_DELAY).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(VendorRequestError);
    const failure = error as VendorRequestError;
    expect(failure.message).toBe("素材上传失败(HTTP 403)：用户额度不足");
    expect(failure.structured).toMatchObject({ method: "POST", httpStatus: 403, upstreamCode: "insufficient_user_quota", category: "balance", retryable: false });
    expect(failure.providerAnswer).toBeUndefined();
    expect(doFetch).toHaveBeenCalledTimes(1);
  });

  it("500 + 嵌套余额原话只上传一次", async () => {
    const message = zhGenerationCommon.observability.error.balance.reason;
    const doFetch = vi.fn(async () => jsonResponse(500, { error: { message } }));
    await expect(postWithUploadRetry(doFetch, NO_DELAY)).rejects.toMatchObject({
      structured: { category: "balance", retryable: false, upstreamMsg: message },
    });
    expect(doFetch).toHaveBeenCalledTimes(1);
  });

  it("402 + type insufficient_user_quota（上传端点实录的形状）→ balance，1 次", async () => {
    const doFetch = vi.fn(async () => jsonResponse(402, { error: { message: "insufficient balance", type: "insufficient_user_quota" } }));
    const error = await postWithUploadRetry(doFetch, NO_DELAY).catch((caught: unknown) => caught);
    expect((error as VendorRequestError).structured).toMatchObject({ category: "balance", retryable: false });
    expect(doFetch).toHaveBeenCalledTimes(1);
  });

  it("429 + insufficient_quota（OpenAI 额度用完）不重试；同为 429 的 rate_limit_exceeded 照旧重试", async () => {
    const exhausted = vi.fn(async () => jsonResponse(429, { error: { message: "You exceeded your current quota", type: "insufficient_quota", code: "insufficient_quota" } }));
    const error = await postWithUploadRetry(exhausted, NO_DELAY).catch((caught: unknown) => caught);
    expect((error as VendorRequestError).structured).toMatchObject({ category: "balance", retryable: false });
    expect(exhausted).toHaveBeenCalledTimes(1);

    const throttled = vi.fn(async () => jsonResponse(429, { error: { message: "Rate limit reached", type: "requests", code: "rate_limit_exceeded" } }));
    const throttledError = await postWithUploadRetry(throttled, NO_DELAY).catch((caught: unknown) => caught);
    expect((throttledError as VendorRequestError).structured).toMatchObject({ category: "quota", retryable: true });
    expect(throttled).toHaveBeenCalledTimes(3);
  });

  it("瞬态一直失败 → 耗尽 maxAttempts 后抛最后一次错误", async () => {
    const doFetch = vi.fn(async () => {
      const err = new Error("fetch failed");
      (err as { cause?: unknown }).cause = { code: "UND_ERR_CONNECT_TIMEOUT" };
      throw err;
    });
    await expect(postWithUploadRetry(doFetch, { maxAttempts: 3, delayMs: 0 })).rejects.toThrow(/fetch failed/);
    expect(doFetch).toHaveBeenCalledTimes(3);
  });

  it("默认 3 次尝试", async () => {
    const doFetch = vi.fn(async () => jsonResponse(503, { error: "unavailable" }));
    await expect(postWithUploadRetry(doFetch, NO_DELAY)).rejects.toThrow(/HTTP 503/);
    expect(doFetch).toHaveBeenCalledTimes(3);
  });
});

it("429 冷却超出预算就保留原错误，不提前重发", async () => {
  const send = vi.fn(async () => new Response("busy", { status: 429, headers: { "Retry-After": "60" } }));
  await expect(postWithUploadRetry(send, NO_DELAY)).rejects.toThrow(/429/);
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([
  ["retry-after-ms", "850", 850],
  ["Retry-After", "2", 2000],
  ["Retry-After", "Wed, 21 Oct 2015 07:28:00 GMT", 3000],
] as const)("429 遵守 %s %s", async (header, value, delay) => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("Wed, 21 Oct 2015 07:27:57 GMT"));
  try {
    vi.mocked(sleep).mockResolvedValueOnce(undefined);
    const send = vi.fn().mockResolvedValueOnce(new Response("busy", { status: 429, headers: { [header]: value } }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    await expect(postWithUploadRetry(send)).resolves.toEqual({ ok: true });
    expect(sleep).toHaveBeenLastCalledWith(delay, undefined, { signal: undefined });
  } finally {
    clock.mockRestore();
  }
});

it("无冷却提示按指数加抖动，等待中可取消", async () => {
  const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
  const controller = new AbortController();
  const send = vi.fn(async () => jsonResponse(429, {}));
  try {
    vi.mocked(sleep).mockResolvedValueOnce(undefined).mockImplementationOnce(async (_, __, options) => {
      controller.abort();
      options?.signal?.throwIfAborted();
    });
    await expect(postWithUploadRetry(send, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(vi.mocked(sleep).mock.calls.slice(-2).map(([ms]) => ms)).toEqual([300, 600]);
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    random.mockRestore();
  }
});
