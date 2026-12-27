// 包在付费提交外面的总时限不许比提交时限短（2026-12-24 验收查出：脚本出图、配音、文本第 300 秒自己断，钱已花、结果丢了）。
import { Worker } from "node:worker_threads";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, type World } from "../../tests/world";
import { PAID_SUBMIT_OUTER_TIMEOUT_MS, VENDOR_SUBMIT_TIMEOUT_MS } from "../shared/vendorSubmitTimeout";
import { SUBMIT_STEP_MAX_MS } from "../../src/workbench/generationCanvas/runner/generationPhaseDeadline";
import { runCustomCallTask, type CustomCallDispatchInput } from "./customCallDispatch";
import { registerCustomCallIpc } from "./customCallIpc";
import { WHOLE_SCRIPT_APPROVED } from "./customCallAdmission";
import { CustomCallScriptError, runCustomCallScript } from "./customCallRunner";
import { runCustomCallSandbox } from "./customCallSandbox";
import { makeApiKeyRecordFromPlain } from "./secrets";

const stand = vi.hoisted(() => ({ delayMs: 0, reply: {} as unknown, sent: 0, handlers: new Map<string, (event: unknown, payload: unknown) => Promise<unknown>>() }));
vi.mock("electron", async (original) => ({
  ...await original<typeof import("electron")>(),
  ipcMain: { handle: (channel: string, handler: (event: unknown, payload: unknown) => Promise<unknown>) => stand.handlers.set(channel, handler) },
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (v: string) => Buffer.from(v), decryptString: (v: Buffer) => v.toString() },
}));
vi.mock("../ipcSenderGuard", () => ({ assertTrustedSender: () => undefined }));
vi.mock("../vendor/vendorBaseFallback", async (original) => ({
  ...await original<typeof import("../vendor/vendorBaseFallback")>(),
  fetchVendorWithBaseFallback: (_url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
    stand.sent += 1;
    const timer = setTimeout(() => resolve(new Response(JSON.stringify(stand.reply), { headers: { "content-type": "application/json" } })), stand.delayMs);
    init.signal?.addEventListener("abort", () => { clearTimeout(timer); reject(init.signal!.reason); }, { once: true });
  }),
}));

let world: World;
let restoreWorld: () => void;
const vendor = { key: "relay", name: "relay", enabled: true, authType: "none", baseUrlHint: "http://relay.example", createdAt: "", updatedAt: "" };
const input = (wantedKind: "image" | "audio" | "text", kind: string): CustomCallDispatchInput => ({
  vendor: vendor as never, model: { modelKey: "m", vendorKey: "relay", kind: wantedKind } as never, apiKey: "", customConfig: {},
  script: "return await http.post('/generate', { prompt })", taskKind: kind as never, kind: kind as never, wantedKind,
  request: { kind, prompt: "p", extras: {} } as never, projectId: "", nodeId: "", taskId: `task-${wantedKind}`,
  spendGate: (async () => undefined) as never, localizeTaskAsset: (async () => { throw new Error("no project"); }) as never,
});

beforeAll(async () => {
  // QuickJS 的 WASM 装载是真异步：开假时钟前先装好。
  await runCustomCallSandbox({ script: "return 1", globals: {}, signal: new AbortController().signal, deadlineAt: Date.now() + 30_000,
    request: async () => null, saveFile: async () => "", redact: (text) => text });
});
beforeEach(() => {
  const now = new Date().toISOString();
  world = buildWorld({ projects: [], encryptedApiKeys: { apimart: makeApiKeyRecordFromPlain("test-key", "apimart", true, now, now) },
    catalog: { models: [{ vendorKey: "apimart", modelKey: "script-image", kind: "image", enabled: true }] } });
  restoreWorld = world.activate();
  stand.sent = 0;
});
afterEach(() => {
  vi.useRealTimers();
  restoreWorld();
  world.cleanup();
});

describe("自定义脚本的付费提交", () => {
  it.each([
    ["出图", "image", "text_to_image", { url: "https://cdn.example/a.png" }],
    ["配音", "audio", "text_to_speech", { url: "https://cdn.example/a.mp3" }],
    ["文本", "text", "chat", { text: "蓝色的云" }],
  ] as const)("%s：服务商第 310 秒回话，结果拿得到", async (_name, wantedKind, kind, reply) => {
    stand.delayMs = 310_000;
    stand.reply = reply;
    vi.useFakeTimers();
    const run = runCustomCallTask(input(wantedKind, kind)).catch((error: unknown) => error);
    await vi.waitFor(() => expect(stand.sent).toBe(1));
    await vi.advanceTimersByTimeAsync(310_100);
    expect(await run).toMatchObject({ status: "succeeded" });
    expect(stand.sent).toBe(1);
  }, 60_000);

  it("设置里的试跑：服务商第 310 秒回图，结果拿得到", async () => {
    stand.delayMs = 310_000;
    stand.reply = { url: "https://cdn.example/a.png" };
    registerCustomCallIpc(() => undefined);
    vi.useFakeTimers();
    const run = stand.handlers.get("nomi:model-catalog:custom-call:test-run")!({}, {
      runId: "slow", vendorKey: "apimart", modelKey: "script-image", script: "return await http.post('/generate', { prompt })",
    });
    await vi.waitFor(() => expect(stand.sent).toBe(1));
    await vi.advanceTimersByTimeAsync(310_100);
    expect(await run).toMatchObject({ state: "succeeded" });
  }, 60_000);
});

describe("外层总时限与提交时限的关系", () => {
  it("提交时限 < 外层总时限 <= 界面「提交中」那一格", () => {
    expect(PAID_SUBMIT_OUTER_TIMEOUT_MS).toBeGreaterThan(VENDOR_SUBMIT_TIMEOUT_MS);
    expect(SUBMIT_STEP_MAX_MS).toBeGreaterThanOrEqual(PAID_SUBMIT_OUTER_TIMEOUT_MS);
  });
});

describe("脚本连续算的上限", () => {
  const sandbox = (script: string, request: () => Promise<unknown> = async () => null) => runCustomCallSandbox({ script, globals: {},
    signal: new AbortController().signal, deadlineAt: Date.now() + PAID_SUBMIT_OUTER_TIMEOUT_MS, request, saveFile: async () => "", redact: (text) => text });

  it.each(["while (true) {}", "while (true) await 0"])("%s 在总时限之前就中断", async (script) => {
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => (now += 100));
    const error = await sandbox(script).catch((reason: Error) => reason);
    vi.mocked(Date.now).mockRestore();
    expect((error as Error).message).toContain("停不下来的循环");
  }, 60_000);

  it("等服务商的时间不算进连续计算：回话迟 60 秒后再算一小段照样成功", async () => {
    const realNow = Date.now.bind(Date);
    let waited = 0;
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + waited);
    const result = await sandbox("await request({}); let n = 0; for (let i = 0; i < 2000000; i++) n += 1; return n",
      async () => { waited += 60_000; return null; });
    vi.mocked(Date.now).mockRestore();
    expect(result).toBe(2_000_000);
  }, 60_000);

  it("a scheduling pause during image processing does not exhaust the CPU budget", async () => {
    const start = Date.now();
    let calls = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => start + (++calls > 4 ? 12_000 : 0));
    try {
      const result = await sandbox("let n = 0; for (let i = 0; i < 2000000; i++) n++; return n");
      expect(calls).toBeGreaterThan(4);
      expect(result).toBe(2_000_000);
    } finally {
      clock.mockRestore();
    }
  });

  it("unrelated worker-thread CPU does not kill the sandbox", async () => {
    const start = Date.now();
    let calls = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => start + (++calls > 4 ? 12_000 : 0));
    const cpuSpy = vi.spyOn(process, "cpuUsage").mockReturnValue({ user: 15_000_000, system: 0 });
    const worker = new Worker("require('node:crypto').pbkdf2Sync('seed', 'salt', 80_000, 32, 'sha256')", { eval: true });
    try {
      const result = await sandbox("let n = 0; for (let i = 0; i < 2000000; i++) n++; return n");
      expect(result).toBe(2_000_000);
      expect(cpuSpy).not.toHaveBeenCalled();
    } finally {
      await worker.terminate();
      cpuSpy.mockRestore();
      clock.mockRestore();
    }
  });

  it("poll() stops at timeoutMs without firing a query at or after the deadline", async () => {
    let queries = 0;
    vi.useFakeTimers();
    try {
      const pending = runCustomCallSandbox({
        script: "return await poll(() => request({}), () => null, { intervalMs: 2500, timeoutMs: 1000 });",
        globals: {},
        signal: new AbortController().signal,
        deadlineAt: Date.now() + 30_000,
        request: async () => { queries += 1; return { status: "running" }; },
        saveFile: async () => "",
        redact: (text) => text,
      }).catch((reason: Error) => reason);
      await vi.advanceTimersByTimeAsync(1100);
      const error = await pending;
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain("轮询超时");
      expect(queries).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("poll() refuses host requests after timeoutMs when callback sleeps past the poll deadline", async () => {
    let queries = 0;
    const error = await runCustomCallSandbox({
      script: "return await poll(async () => { await sleep(1150); return await request({}); }, () => null, { intervalMs: 2500, timeoutMs: 1000 });",
      globals: {},
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 30_000,
      request: async () => { queries += 1; return { status: "running" }; },
      saveFile: async () => "",
      redact: (text) => text,
    }).catch((reason: Error) => reason);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("轮询超时");
    expect(queries).toBe(0);
  });

  it("正当的重活不被误杀：3MB 图片转 base64", async () => {
    const script = "const b = await request({}); const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'; let out = '';"
      + "for (let i = 0; i < b.length; i += 3) { const n = (b[i] << 16) | (b[i+1] << 8) | b[i+2]; out += a[n >>> 18] + a[(n >>> 12) & 63] + a[(n >>> 6) & 63] + a[n & 63]; }"
      + "return out.length";
    expect(await sandbox(script, async () => new ArrayBuffer(3 * 1024 * 1024))).toBe(4 * 1024 * 1024);
  }, 60_000);
});

// 试跑面板那行「脚本没有发出任何网络请求」只在记录真空时写：发出那一刻就记，回话到不到都在。
describe("请求记录：发出那一刻就记", () => {
  const run = (script: string) => runCustomCallScript({ vendor: vendor as never, model: { modelKey: "m", vendorKey: "relay", kind: "image" } as never,
    apiKey: "", admission: WHOLE_SCRIPT_APPROVED, script, prompt: "p", params: {}, taskKind: "text_to_image" })
    .then((result) => result.transcript, (error: CustomCallScriptError) => error.transcript);

  it("忘写 await 就返回：记录里有这一笔，停在等回话", async () => {
    stand.delayMs = 500;
    stand.reply = { url: "https://cdn.example/a.png" };
    const transcript = await run("const r = http.post('/generate', { prompt }); return r.data[0].url");
    expect(transcript).toMatchObject([{ method: "POST", status: "pending" }]);
  }, 60_000);

  it("发完就死循环：记录里有这一笔", async () => {
    stand.delayMs = 500;
    stand.reply = { url: "https://cdn.example/a.png" };
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => (now += 100));
    const transcript = await run("http.post('/generate', { prompt }); while (true) {}");
    vi.mocked(Date.now).mockRestore();
    expect(transcript).toMatchObject([{ method: "POST", status: "pending" }]);
  }, 60_000);

  it("回话到了在原地补全；一个请求都没发时记录是空的", async () => {
    stand.delayMs = 0;
    stand.reply = { url: "https://cdn.example/a.png" };
    expect(await run("return await http.post('/generate', { prompt })")).toMatchObject([{ status: "ok", responsePreview: expect.any(String) }]);
    expect(await run("throw new Error('x')")).toEqual([]);
  }, 60_000);
});
