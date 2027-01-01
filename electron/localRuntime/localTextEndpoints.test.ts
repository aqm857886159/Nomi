// 本地文本端点探测 + 能力预检的 R16 端到端单测：起**真 HTTP stub 服务器**模拟本地运行时，
// 覆盖「探到→列表」「未开服务时安静」「能力预检 支持 Agent / 仅对话 / 探不出」全路径。
// 不 mock fetch——用真 node:http server + appFetch 真的发请求，证明 wire 对得上。
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isKnownLocalTextEndpoint,
  probeLocalTextEndpoints,
  probeLocalTextModelList,
  localTextBaseUrl,
  candidatesFromEnv,
  type LocalTextRuntimeCandidate,
} from "./localTextEndpoints";
import { probeLocalTextCapability } from "./localTextCapabilityProbe";
import { LOCAL_TEXT_VENDOR_SEED, LOCAL_TEXT_VENDOR_KEY } from "./localTextVendorSeed";
import { BUILTIN_VENDOR_SEEDS } from "../catalog/builtinVendorSeeds";

type StubOptions = {
  /** /v1/models 返回的模型 id（缺省一个）。null = /v1/models 返回非列表（模拟 SPA HTML）。 */
  models?: string[] | null;
  /** /v1/chat/completions 是否回 tool_calls（true=支持工具；false=只回文本）。 */
  toolCalls?: boolean;
  /** 收到的 Authorization 头（断言本地无鉴权时不发空 Bearer）。 */
  onAuthHeader?: (value: string | undefined) => void;
};

async function startStub(options: StubOptions): Promise<{ port: number; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    options.onAuthHeader?.(req.headers.authorization);
    res.setHeader("Content-Type", "application/json");
    // Keep the shutdown test on a fresh connection after closing its listener.
    res.setHeader("Connection", "close");
    if (req.url === "/v1/models") {
      if (options.models === null) return res.end("<!doctype html><html>not a list</html>");
      const list = options.models ?? ["llama3.1"];
      return res.end(JSON.stringify({ object: "list", data: list.map((id) => ({ id, object: "model" })) }));
    }
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      const message = options.toolCalls
        ? { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "report_ready", arguments: '{"ok":true}' } }] }
        : { role: "assistant", content: "hi" };
      return res.end(JSON.stringify({ choices: [{ index: 0, message, finish_reason: options.toolCalls ? "tool_calls" : "stop" }] }));
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { port, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const servers: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

function candidateFor(port: number): LocalTextRuntimeCandidate {
  return { id: "ollama", label: "Ollama", port, homepage: "https://ollama.com/download" };
}

describe("本地文本端点探测（真 HTTP stub）", () => {
  it("探到运行中的端口并拉出模型列表", async () => {
    const stub = await startStub({ models: ["llama3.1", "qwen2.5"] });
    servers.push(stub);
    const result = await probeLocalTextEndpoints({ candidates: [candidateFor(stub.port)] });
    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]).toMatchObject({
      id: "ollama",
      label: "Ollama",
      baseUrl: localTextBaseUrl("127.0.0.1", stub.port),
      models: ["llama3.1", "qwen2.5"],
    });
  });

  it("没开服务时安静返回空 hits（不报错）", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }));
    const result = await probeLocalTextEndpoints({ candidates: [candidateFor(59_999)], fetchImpl });
    expect(result.hits).toEqual([]);
  });

  it("端口在跑但 /v1/models 回的是 HTML（SPA）→ 不算命中", async () => {
    const stub = await startStub({ models: null });
    servers.push(stub);
    const result = await probeLocalTextEndpoints({ candidates: [candidateFor(stub.port)] });
    expect(result.hits).toEqual([]);
  });

  it("探测不带 Authorization 头（本地无鉴权，避免空 Bearer 被拒）", async () => {
    let seen: string | undefined = "unset";
    const stub = await startStub({ models: ["m"], onAuthHeader: (v) => { seen = v; } });
    servers.push(stub);
    await probeLocalTextEndpoints({ candidates: [candidateFor(stub.port)] });
    expect(seen).toBeUndefined();
  });
});

describe("本地模型 vendor 种子（进内置单一清单，默认关、无鉴权）", () => {
  it("LOCAL_TEXT_VENDOR_SEED 注册在 BUILTIN_VENDOR_SEEDS 且形状正确", () => {
    const seed = BUILTIN_VENDOR_SEEDS.find((s) => s.key === LOCAL_TEXT_VENDOR_KEY);
    expect(seed).toBe(LOCAL_TEXT_VENDOR_SEED);
    // 无鉴权本地端点：authType none、默认关（用户显式连才翻 enabled）。
    expect(seed?.authType).toBe("none");
    expect(seed?.enabled).toBe(false);
    // 回环占位 baseUrl（不参与 host 别名，真实端口由卡片探测后写 baseUrlHint）。
    expect(seed?.baseUrl).toBe("local://text");
  });
});

describe("NOMI_LOCAL_TEXT_PROBE_BASE_URLS env 覆盖（走查把探测指向 stub）", () => {
  it("空/非法 → null（回落默认端口扫描）", () => {
    expect(candidatesFromEnv(undefined)).toBeNull();
    expect(candidatesFromEnv("")).toBeNull();
    expect(candidatesFromEnv("not-a-url")).toBeNull();
  });

  it("解析 http baseURL 并保留完整 origin + 补 /v1", () => {
    const parsed = candidatesFromEnv("http://127.0.0.1:59123");
    expect(parsed).toHaveLength(1);
    expect(parsed?.[0].baseUrlOverride).toBe("http://127.0.0.1:59123/v1");
  });

  it("env 覆盖下探到本轮 stub，停止监听后复查连接失败", async () => {
    const stub = await startStub({ models: ["env-model"] });
    const baseUrl = localTextBaseUrl("127.0.0.1", stub.port);
    vi.stubEnv("NOMI_LOCAL_TEXT_PROBE_BASE_URLS", baseUrl);
    try {
      const result = await probeLocalTextEndpoints();
      expect(result.hits).toHaveLength(1);
      expect(result.hits[0].models).toEqual(["env-model"]);
      await expect(probeLocalTextModelList(baseUrl)).resolves.toEqual({
        status: "ready", models: ["env-model"], complete: true,
      });
    } finally {
      await stub.close();
    }
    await expect(probeLocalTextModelList(baseUrl)).resolves.toEqual({ status: "unreachable" });
  });
});

// 预检会真叫一次模型：探不到的地址（可能是按次收费的服务）不许从这条路叫。
it("能力预检只认本机这几家的地址", () => {
  expect(isKnownLocalTextEndpoint(localTextBaseUrl("127.0.0.1", 11434))).toBe(true);
  for (const other of ["https://api.example.com/v1", "http://127.0.0.1:59998/v1", ""]) expect(isKnownLocalTextEndpoint(other)).toBe(false);
});

describe("本地文本能力预检（真 HTTP stub）", () => {
  it("模型回 tool_calls → 判定支持 Agent", async () => {
    const stub = await startStub({ models: ["m"], toolCalls: true });
    servers.push(stub);
    const r = await probeLocalTextCapability({ baseUrl: localTextBaseUrl("127.0.0.1", stub.port), modelId: "m" });
    expect(r.verdict).toBe("agent");
  });

  it("模型只回文本 → 判定仅对话", async () => {
    const stub = await startStub({ models: ["m"], toolCalls: false });
    servers.push(stub);
    const r = await probeLocalTextCapability({ baseUrl: localTextBaseUrl("127.0.0.1", stub.port), modelId: "m" });
    expect(r.verdict).toBe("chat-only");
  });

  it("端点跑不通 → 判定探不出（unknown），不假装知道", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }));
    const r = await probeLocalTextCapability(
      { baseUrl: localTextBaseUrl("127.0.0.1", 59_998), modelId: "m" },
      { fetchImpl },
    );
    expect(r.verdict).toBe("unknown");
    expect(r.detail).toBeTruthy();
  });

  it("能力预检不带 Authorization 头（本地无鉴权）", async () => {
    let seen: string | undefined = "unset";
    const stub = await startStub({ models: ["m"], toolCalls: true, onAuthHeader: (v) => { seen = v; } });
    servers.push(stub);
    await probeLocalTextCapability({ baseUrl: localTextBaseUrl("127.0.0.1", stub.port), modelId: "m" });
    expect(seen).toBeUndefined();
  });
});

it("rejects automatic redirects during the local text capability probe", async () => {
  const baseUrl = localTextBaseUrl("127.0.0.1", 11434);
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    choices: [{ message: { content: "fixture response" } }],
  }));
  const result = await probeLocalTextCapability({ baseUrl, modelId: "m" }, { fetchImpl });
  expect(result.verdict).toBe("chat-only");
  expect(fetchImpl.mock.calls).toEqual([
    [`${baseUrl}/chat/completions`, expect.objectContaining({ method: "POST", redirect: "error" })],
  ]);
});

describe("configured local text connection probe", () => {
  it("queries only the configured local model list and reports partial results", async () => {
    const base = "http://127.0.0.1:11434/v1";
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ object: "list", data: [{ id: "selected-model" }] }))
      .mockResolvedValueOnce(Response.json({ data: [{ id: "other-model" }], next: "https://other.invalid/models" }))
      .mockResolvedValueOnce(Response.json({ object: "list", data: [] }));
    await expect(probeLocalTextModelList(base, { fetchImpl }))
      .resolves.toEqual({ status: "ready", models: ["selected-model"], complete: true });
    await expect(probeLocalTextModelList(base, { fetchImpl }))
      .resolves.toEqual({ status: "ready", models: ["other-model"], complete: false });
    await expect(probeLocalTextModelList(base, { fetchImpl }))
      .resolves.toEqual({ status: "ready", models: [], complete: true });
    expect(fetchImpl.mock.calls).toEqual(Array.from({ length: 3 }, () => [
      `${base}/models`, { method: "GET", redirect: "error", signal: expect.any(AbortSignal) },
    ]));
  });

  it("distinguishes refusal from a timeout or a non-list response", async () => {
    const base = "http://127.0.0.1:11434/v1";
    const fetchImpl = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }))
      .mockRejectedValueOnce(new DOMException("Timed out", "TimeoutError"))
      .mockResolvedValueOnce(new Response("<!doctype html>"));
    await expect(probeLocalTextModelList(base, { fetchImpl })).resolves.toEqual({ status: "unreachable" });
    await expect(probeLocalTextModelList(base, { fetchImpl })).resolves.toEqual({ status: "unknown" });
    await expect(probeLocalTextModelList(base, { fetchImpl })).resolves.toEqual({ status: "unknown" });
  });

  it("does not query addresses outside the local text discovery candidates", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(probeLocalTextModelList("https://unconfigured.invalid/v1", { fetchImpl }))
      .resolves.toEqual({ status: "unknown" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

it("reports only the configured candidate's failed discovery without requesting it twice", async () => {
  const baseUrl = localTextBaseUrl("127.0.0.1", 11434);
  const fetchImpl = vi.fn<typeof fetch>(async (input) => {
    if (input === `${baseUrl}/models`) throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
    return Response.json({ data: [{ id: "different-service-model" }] });
  });
  const accept = vi.fn();
  const discovery = await probeLocalTextEndpoints({
    candidates: [candidateFor(11434), candidateFor(1234)],
    fetchImpl,
    configuredObservation: { baseUrl, accept },
  });
  expect(discovery.hits).toMatchObject([{ models: ["different-service-model"] }]);
  expect(accept).toHaveBeenCalledOnce();
  await expect(accept.mock.calls[0][0]).resolves.toEqual({ status: "unreachable" });
  expect(fetchImpl.mock.calls).toEqual([
    [`${baseUrl}/models`, expect.objectContaining({ redirect: "error" })],
    ["http://127.0.0.1:1234/v1/models", expect.objectContaining({ method: "GET", redirect: "error" })],
  ]);
});
