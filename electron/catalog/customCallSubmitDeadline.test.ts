// 包在付费提交外面的总时限不许比提交时限短（2026-12-24 验收查出：脚本出图、配音、文本第 300 秒自己断，钱已花、结果丢了）。
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, type World } from "../../tests/world";
import { PAID_SUBMIT_OUTER_TIMEOUT_MS, VENDOR_SUBMIT_TIMEOUT_MS } from "../shared/vendorSubmitTimeout";
import { SUBMIT_STEP_MAX_MS } from "../../src/workbench/generationCanvas/runner/generationPhaseDeadline";
import { runCustomCallTask, type CustomCallDispatchInput } from "./customCallDispatch";
import { registerCustomCallIpc } from "./customCallIpc";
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
  request: { kind, prompt: "p", extras: {} } as never, projectId: "", nodeId: "", grantId: "g", taskId: `task-${wantedKind}`,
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

  it("正当的重活不被误杀：3MB 图片转 base64", async () => {
    const script = "const b = await request({}); const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'; let out = '';"
      + "for (let i = 0; i < b.length; i += 3) { const n = (b[i] << 16) | (b[i+1] << 8) | b[i+2]; out += a[n >>> 18] + a[(n >>> 12) & 63] + a[(n >>> 6) & 63] + a[n & 63]; }"
      + "return out.length";
    expect(await sandbox(script, async () => new ArrayBuffer(3 * 1024 * 1024))).toBe(4 * 1024 * 1024);
  }, 60_000);
});
