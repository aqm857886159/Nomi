// 付费提交等多久：出图提交最多 10 分钟（同步出图的服务商要画几分钟才回话），查询、取消、小请求仍是 120 秒。
// 三个钟都得放行：请求定时器、出网库的响应头时限（缺省 300 秒）、渲染层「提交中」那一格。
import { Agent, ProxyAgent } from "undici";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestJson, VendorRequestError } from "./vendorHttp";
import { VENDOR_SUBMIT_TIMEOUT_MS } from "../shared/vendorSubmitTimeout";
import type { Vendor } from "../catalog/types";

const vendor = { key: "relay", authType: "bearer", baseUrlHint: "http://127.0.0.1:9" } as unknown as Vendor;
const url = "http://127.0.0.1:9/v1/images/generations";

afterEach(() => {
  vi.stubEnv("NOMI_VENDOR_HTTP_TIMEOUT_MS", undefined);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** 服务商在 `afterMs` 之后才回话；请求被掐就按掐的原因失败。 */
const repliesAfter = (afterMs: number) => ((_target: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
  const timer = setTimeout(() => resolve(new Response('{"ok":true}', { headers: { "content-type": "application/json" } })), afterMs);
  init?.signal?.addEventListener("abort", () => { clearTimeout(timer); reject(init.signal!.reason); });
})) as typeof fetch;

async function run(afterMs: number, paidSubmit: boolean): Promise<unknown> {
  vi.useFakeTimers();
  const pending = requestJson(vendor, "k", "POST", url, {}, {}, { a: 1 }, undefined, { paidSubmit, fetchImpl: repliesAfter(afterMs) })
    .catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(afterMs + 1);
  return pending;
}

const timedOut = (value: unknown) => value instanceof VendorRequestError && /timeout|超时/i.test(`${value.structured.category} ${value.message}`);

describe("付费提交等多久", () => {
  it.each([200_000, 400_000])("服务商 %i 毫秒后回图：提交拿到结果", async (afterMs) => {
    expect(await run(afterMs, true)).toEqual({ ok: true });
  });

  it("超过 10 分钟仍然掐断", async () => {
    expect(timedOut(await run(VENDOR_SUBMIT_TIMEOUT_MS + 1_000, true))).toBe(true);
  });

  it("查询、取消与小请求仍在 120 秒断开", async () => {
    expect(timedOut(await run(121_000, false))).toBe(true);
  });

  it("环境变量两种都压得住", async () => {
    vi.stubEnv("NOMI_VENDOR_HTTP_TIMEOUT_MS", "1000");
    expect(timedOut(await run(2_000, true))).toBe(true);
  });
});

describe("提交那一发不受出网库缺省时限", () => {
  const dispatchedOptions = async (target: Vendor, paidSubmit: boolean) => {
    const seen: Array<{ headersTimeout?: number; bodyTimeout?: number }> = [];
    const record = function (options: unknown) { seen.push(options as never); return true; };
    vi.spyOn(Agent.prototype, "dispatch").mockImplementation(record);
    vi.spyOn(ProxyAgent.prototype, "dispatch").mockImplementation(record);
    await requestJson(target, "k", "POST", url, {}, {}, { a: 1 }, undefined, {
      paidSubmit,
      fetchImpl: (async (_target: string, init?: RequestInit & { dispatcher?: import("undici").Dispatcher }) => {
        init!.dispatcher!.dispatch({ origin: "http://relay.example", path: "/", method: "POST" }, {});
        return new Response("{}", { headers: { "content-type": "application/json" } });
      }) as typeof fetch,
    });
    return seen[0]!;
  };

  it.each([
    ["这一次请求专用的连接", vendor],
    ["服务商自带的 HTTP 代理", { ...vendor, network: { proxyUrl: "http://127.0.0.1:1080" } } as unknown as Vendor],
    ["服务商自带的 SOCKS 代理", { ...vendor, network: { proxyUrl: "socks5://127.0.0.1:1080" } } as unknown as Vendor],
  ])("%s", async (_name, target) => {
    expect(await dispatchedOptions(target, true)).toMatchObject({ headersTimeout: 0, bodyTimeout: 0 });
  });

  it("声明成 GET 的付费提交也一样；查询的 GET 照旧走共享连接、120 秒断", async () => {
    const seen: Array<{ headersTimeout?: number; bodyTimeout?: number }> = [];
    vi.spyOn(Agent.prototype, "dispatch").mockImplementation((options: unknown) => { seen.push(options as never); return true; });
    const routes: unknown[] = [];
    const send = (paidSubmit: boolean) => requestJson(vendor, "k", "GET", url, {}, {}, undefined, undefined, {
      paidSubmit,
      fetchImpl: (async (_target: string, init?: RequestInit & { dispatcher?: import("undici").Dispatcher }) => {
        routes.push(init!.dispatcher);
        init!.dispatcher?.dispatch({ origin: "http://relay.example", path: "/", method: "GET" }, {});
        return new Response("{}", { headers: { "content-type": "application/json" } });
      }) as typeof fetch,
    });
    await send(true);
    expect(seen[0]).toMatchObject({ headersTimeout: 0, bodyTimeout: 0 });
    await send(false);
    expect(routes[1]).toBeUndefined();
    vi.useFakeTimers();
    const query = requestJson(vendor, "k", "GET", url, {}, {}, undefined, undefined, { fetchImpl: repliesAfter(121_000) }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(121_001);
    expect(timedOut(await query)).toBe(true);
  });

  it("不是提交就不动出网库的时限", async () => {
    expect((await dispatchedOptions(vendor, false)).headersTimeout).toBeUndefined();
  });
});
