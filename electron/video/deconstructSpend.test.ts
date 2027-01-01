// 拆一条片子的钱：一镜一单、整批只问一次。从 deconstructVideo 走到真 HTTP（本机假供应商），账是真账；
// 只把切镜、抽帧、取音轨换成现成文件。真账、真目录、真发送：批没批、发没发几次，看供应商收到了什么。
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { detectShotCuts } from "./detectShotCuts";
import { reply, startTextUpstream, type UpstreamReply, type UpstreamRequest } from "../../tests/fixtures/textTasks/textUpstream";
import { FIXTURE_PNG } from "../../tests/fixtures/textTasks/textTaskCallerState";
import { buildWorld, type World } from "../../tests/world";
import * as bridge from "../capabilityCore/rendererBridge";
import { desktopT } from "../i18n";
import i18n from "../../src/i18n";
import { priceTotalsForDisplay } from "../shared/contracts/vendorPriceTotals";
import { deconstructionResumeAction } from "../../src/workbench/generationCanvas/nodes/shotTable/deconstructionLifecycle";
import { describeSurfaceFailure } from "../../src/workbench/observability/classifyError";
import { NOTHING_PAUSED } from "../shared/contracts/pausedFeatures";
import { DECONSTRUCT_ASK_ABOVE_CALLS, type DeconstructionReading, type DeconstructionShot } from "../shared/canvas/shotTable";

type Card = { intent: string; callCount: number; quote: { lines: unknown[] }; legs: unknown[] };
const stand = vi.hoisted(() => ({ shots: 3, audio: false, say: true, cards: [] as unknown[], whileAsking: null as null | (() => void), whileProbing: null as null | (() => void), projectDir: "", png: Buffer.alloc(0) }));
vi.mock("electron", async (original) => ({ ...await original<typeof import("electron")>(), ipcMain: { handle: () => undefined, on: () => undefined }, webContents: { getAllWebContents: () => [] } }));
vi.mock("../capabilityCore/rendererBridge", async (original) => ({
  ...await original<typeof import("../capabilityCore/rendererBridge")>(),
  requestRendererDecision: async (_op: string, card: unknown) => { stand.cards.push(card); stand.whileAsking?.(); return { confirmed: stand.say }; },
}));
// 「强退重开」要换一份全新的内存；共用的网络替身留着旧那份出网账，这里跟着换，否则断线会被记成「没发出去」。
vi.mock("../appFetch", () => ({ appFetch: async (input: string, init?: RequestInit) =>
  (await import("../outboundDispatchEvidence")).handOffToNetwork(input, init, () => globalThis.fetch(input, init)) }));
// 每镜 2 秒，第 n 镜在 (2n-1) 秒抽一帧（framesPerShot = 1）。
vi.mock("../export/mediaProbe", async (original) => ({ ...await original<typeof import("../export/mediaProbe")>(), probeMediaMetadata: async () => { stand.whileProbing?.(); return { durationSeconds: stand.shots * 2, hasAudio: stand.audio }; } }));
vi.mock("./detectShotCuts", () => ({ detectShotCuts: vi.fn(async () => ({
  cuts: Array.from({ length: stand.shots - 1 }, (_, nth) => ({ seconds: (nth + 1) * 2, score: 0.9 })),
  coverage: { detectedCuts: stand.shots - 1, keptCuts: stand.shots - 1, appliedThreshold: 0.1, capped: false, coveredSeconds: (stand.shots - 1) * 2, durationSeconds: stand.shots * 2 },
})) }));
const file = (name: string, bytes: Buffer) => { fs.writeFileSync(path.join(stand.projectDir, "assets", name), bytes); return `nomi-local://asset/film/assets/${name}`; };
vi.mock("./extractVideoFrame", () => ({
  resolveVideoLocalPath: async () => ({ filePath: "/unused.mp4", cleanup: () => undefined }),
  extractFilmFrame: async ({ seconds }: { seconds: number }) => ({ url: file(`frame-${Math.ceil(seconds / 2)}.png`, stand.png) }),
}));
vi.mock("./extractAudioTrack", () => ({ extractAudioTrack: async () => ({ url: file("track.mp3", Buffer.from("ID3-audio")), hasAudio: true, durationSeconds: stand.shots * 2 }) }));

const VISION = { vendorKey: "reader", modelKey: "eyes-1" };
const SPEECH = { vendorKey: "reader", modelKey: "ears-1" };
/** 只会配音、不会转写的声音模型。 */
const MUTE = { vendorKey: "reader", modelKey: "mute-1" };
const VIDEO = "nomi-local://asset/film/assets/film.mp4";
const reading = (request: UpstreamRequest) => reply.text(JSON.stringify({ shotSize: "中景", visual: `第 ${shotOf(request)} 镜` }));
const SPOKEN: UpstreamReply = reply.http(200, { text: "你好", language: "zh", segments: [{ start: 0, end: 1, text: "你好" }] });

let world: World;
let leave: () => void;
let vendor: Awaited<ReturnType<typeof startTextUpstream>>;
let answer: (request: UpstreamRequest, nth: number) => UpstreamReply;

const isSpeech = (request: UpstreamRequest) => request.path.endsWith("/audio/transcriptions");
/** 供应商收到的是第几镜：认提示词里那句「第 N 个镜头」。 */
const shotOf = (request: UpstreamRequest) => isSpeech(request) ? 0 : Number(/第 (\d+) 个镜头/.exec(JSON.stringify(request.body))?.[1]);
/** 每一镜（0 = 转写）各发了几次。 */
const sent = () => vendor.requests.map(shotOf).sort((a, b) => a - b);
const upTo = (shots: number, speech = false) => Array.from({ length: shots + (speech ? 1 : 0) }, (_, nth) => nth + (speech ? 0 : 1));
const cards = () => stand.cards as Card[];
const ledgerDir = () => path.join(world.settingsDir, "app-executions", ".nomi", "runs");

beforeEach(async () => {
  answer = (request) => isSpeech(request) ? SPOKEN : reading(request);
  vendor = await startTextUpstream("openai-compatible", (request, nth) => answer(request, nth));
  world = buildWorld({ projects: [{ id: "film", name: "雨夜" }], builtinSeeds: false, catalog: {
    vendors: [{ key: "reader", name: "Reader", enabled: true, authType: "none", providerKind: "openai-compatible", baseUrlHint: vendor.baseURL }],
    models: [{ ...VISION, kind: "text", enabled: true, selectable: true }, { ...SPEECH, kind: "audio", enabled: true }, { ...MUTE, kind: "audio", enabled: true }],
    mappings: [{ id: "ears", vendorKey: "reader", modelKey: "ears-1", taskKind: "transcribe", name: "转写", enabled: true, create: {
      method: "POST", path: `${vendor.baseURL}/audio/transcriptions`, multipart: {
        fields: { model: "{{model.modelKey}}", language: "{{request.params.language}}" }, fileField: "file", fileSource: "{{request.params.file}}", fileKind: "audio", filename: "audio",
      }, response_mapping: { text: "text" },
    } }, { id: "voice", vendorKey: "reader", modelKey: "mute-1", taskKind: "text_to_audio", name: "配音", enabled: true, create: { method: "POST", path: `${vendor.baseURL}/audio/speech`, body: { model: "{{model.modelKey}}" } } }],
  } });
  leave = world.activate();
  Object.assign(stand, { shots: 3, audio: false, say: true, cards: [], whileAsking: null, whileProbing: null, projectDir: await filmDir(), png: FIXTURE_PNG });
  fs.mkdirSync(path.join(stand.projectDir, "assets"), { recursive: true });
  file("film.mp4", Buffer.from("film"));
});
afterEach(async () => { await vendor.close(); leave(); world.cleanup(); vi.resetModules(); });

// 每条用例后都换一份全新的内存（等于重开软件），所以产品模块都在用的那一刻现取。
const setting = async () => await import("../catalog/rendererCatalogMutation");
const visionResolver = async () => (await import("./deconstructVisionLeg")).resolveVisionLeg;
const pauseReader = async () => (await import("../update/pausedFeatures")).adoptPausedList({
  ...NOTHING_PAUSED, pausedModels: [{ vendor: VISION.vendorKey, model: VISION.modelKey }],
}, Date.now());
const filmDir = async () => (await import("../projects/repository")).projectDirById("film");
/** 设置页改价的那个口。 */
const priceSetter = async () => {
  const { upsertRendererCatalogModel } = await import("../catalog/rendererCatalogMutation");
  return (cost: number, leg: "vision" | "speech" = "vision") => {
    const model = leg === "vision" ? { ...VISION, kind: "text" } : { ...SPEECH, kind: "audio" };
    upsertRendererCatalogModel({ ...model, pricing: { cost, enabled: true, specCosts: [] } });
  };
};
type Options = Partial<import("./deconstructVideo").DeconstructVideoOptions>;
const film = { videoUrl: VIDEO, projectId: "film", nodeId: "table-1", framesPerShot: 1, vision: VISION };
const translate = (lng: string) => (key: string, options?: Record<string, unknown>) => i18n.t(key, { ...options, lng, defaultValue: key });
const estimate = async (asked: Parameters<typeof import("./deconstructSpend").estimateDeconstruction>[0] = { vision: VISION }) =>
  (await import("./deconstructSpend")).estimateDeconstruction(asked);
async function remainingQuote() {
  const { quoteDeconstruction } = await import("./deconstructVideo");
  return quoteDeconstruction(film, new AbortController().signal);
}
async function resumeButton() {
  return deconstructionResumeAction(await remainingQuote(), "zh-CN", "credits", translate("zh-CN"));
}
async function deconstruct(options: Options = {}, payload: Partial<import("./deconstructVideo").DeconstructVideoPayload> = {}) {
  const { deconstructVideo } = await import("./deconstructVideo");
  return deconstructVideo({ ...film, ...payload },
    { origin: { kind: "nomi-ui-click" }, signal: new AbortController().signal, ...options });
}
const batchOf = async (signal: AbortSignal) => (await (await import("./deconstructSpend")).openDeconstructBatch({
  projectId: "film", nodeId: "table-1", videoUrl: VIDEO, vision: VISION, transcribe: null, again: false, origin: { kind: "nomi-ui-click" }, signal,
  shots: [{ index: 1, prompt: "第 1 个镜头", frameSeconds: [1] }], count: { quoted: () => undefined, admitted: () => undefined },
}))!;

describe("问几次", () => {
  it.each<[string, number, boolean, "nomi-ui-click" | "remote", number]>([
    ["29 镜 + 转写 = 30 次，主窗口里起的（他亲手点的、应用内助手替他起的）", 29, true, "nomi-ui-click", 0],
    ["30 镜 = 30 次，主窗口里起的", 30, false, "nomi-ui-click", 0],
    ["30 镜 + 转写 = 31 次，主窗口里起的", 30, true, "nomi-ui-click", 1],
    ["外部助手起的，1 次也问", 1, false, "remote", 1],
  ])("%s", async (_name, shots, audio, kind, asked) => {
    Object.assign(stand, { shots, audio });
    const table = await deconstruct({ origin: { kind } });
    expect(table).toMatchObject({ failedShotIndexes: [] });
    expect(cards()).toHaveLength(asked);
    // 每镜恰好一次，转写恰好一次；账上一单一本。
    expect(sent()).toEqual(upTo(shots, audio));
    expect(fs.readdirSync(ledgerDir())).toHaveLength(shots + (audio ? 1 : 0));
    if (!asked) return;
    expect(cards()[0]).toMatchObject({ intent: "deconstruct", projectName: "雨夜", nodeId: "table-1", callCount: sent().length, shotCount: shots,
      legs: [{ role: "vision", vendor: "reader", modelKey: "eyes-1" }, ...(audio ? [{ role: "transcribe", vendor: "reader", modelKey: "ears-1" }] : [])] });
    expect(cards()[0].quote.lines).toHaveLength(sent().length);
  });

  it("他说不：一个请求都没发", async () => {
    Object.assign(stand, { shots: DECONSTRUCT_ASK_ABOVE_CALLS + 1, say: false });
    await expect(deconstruct()).rejects.toThrow("deconstruct cancelled");
    expect(sent()).toEqual([]);
  });
});

describe("发出去的就是报过价的那一份", () => {
  it("自动读图：目录首行停用，另有不能读图的行，同名的另一渠道才可用；预估身份、付费卡及本机假供应商一致", async () => {
    const second = await startTextUpstream("openai-compatible", reading);
    try {
      const { upsertRendererCatalogVendor, upsertRendererCatalogModel } = await setting();
      upsertRendererCatalogModel({ ...VISION, kind: "text", enabled: false, meta: { supportsImageInput: true, autoImageReader: true } });
      upsertRendererCatalogModel({ vendorKey: VISION.vendorKey, modelKey: "blind", kind: "text", enabled: true, meta: { supportsImageInput: false, autoImageReader: true } });
      const other = { vendorKey: "better-reader", modelKey: VISION.modelKey };
      upsertRendererCatalogVendor({ key: other.vendorKey, name: "Better reader", enabled: true, authType: "none", providerKind: "openai-compatible", baseUrlHint: second.baseURL });
      upsertRendererCatalogModel({ ...other, kind: "text", enabled: true, meta: { supportsImageInput: true } });
      const resolveVisionLeg = await visionResolver();
      expect(resolveVisionLeg({})).toEqual(other);
      expect(() => resolveVisionLeg({ requested: VISION })).toThrow();
      await expect(deconstruct({ origin: { kind: "remote" } })).rejects.toThrow();
      expect(cards()).toEqual([]);
      expect(second.requests).toEqual([]);
      await deconstruct({ origin: { kind: "remote" } }, { vision: undefined, resumeQuoteId: (await estimate({})).quoteId });
      expect(cards()[0]).toMatchObject({ legs: [{ role: "vision", vendor: other.vendorKey, modelKey: other.modelKey }] });
      expect(second.requests.map((request) => request.body.model)).toEqual(upTo(3).map(() => other.modelKey));
      expect(vendor.requests).toEqual([]);
    } finally { await second.close(); }
  });

  it("显式读图模型暂时停用：读图身份解析与拆解发送均拒绝，零报价、零真实调用", async () => {
    await pauseReader();
    const resolveVisionLeg = await visionResolver();
    expect(() => resolveVisionLeg({ requested: VISION })).toThrow();
    await expect(deconstruct({ origin: { kind: "remote" } })).rejects.toThrow();
    expect(cards()).toEqual([]);
    expect(vendor.requests).toEqual([]);
    expect(() => resolveVisionLeg({})).toThrow();
    await expect(deconstruct({ origin: { kind: "remote" } }, { vision: undefined })).rejects.toThrow();
    expect(cards()).toEqual([]);
    expect(vendor.requests).toEqual([]);
  });

  it("卡还开着时价变了：一单都不发，整件停下说清为什么", async () => {
  it("34 镜读完 10 镜涨价：按钮只报余下 24 镜，再涨一次整批停下，按最新价继续只补未答的单", async () => {
    Object.assign(stand, { shots: 34, audio: true });
    const price = await priceSetter();
    price(2);
    answer = (request) => {
      if (isSpeech(request)) return reply.http(400, { error: { message: "invalid audio" } });
      if (shotOf(request) === 10) price(3);
      return reading(request);
    };
    await expect(deconstruct({}, { concurrency: 1 })).rejects.toThrow("price-changed");
    expect(cards()).toMatchObject([{ callCount: 35, shotCount: 34 }]);
    expect(sent()).toEqual(upTo(10, true));
    const old = await resumeButton();
    expect(old.label).toBe("继续拆 24 镜 · 至少 72 积分");
    price(4);
    await expect(deconstruct({}, { resumeQuoteId: old.resumeQuoteId })).rejects.toThrow("price-changed");
    expect(sent()).toEqual(upTo(10, true));
    const fresh = await resumeButton();
    expect(fresh.label).toBe("继续拆 24 镜 · 至少 96 积分");

    answer = (request) => isSpeech(request) ? SPOKEN : reading(request);
    const result = await deconstruct({}, { resumeQuoteId: fresh.resumeQuoteId });
    expect(result.failedShotIndexes).toEqual([]);
    expect(result.shots[0].dialogue).toBe("你好");
    expect(sent()).toEqual([0, ...upTo(34, true)]);
    expect(cards()).toHaveLength(1);
  });

  it("读图断线后又涨价：重发的风险随剩余价一起给他看，之前收到的答案不会再发", async () => {
    stand.shots = 12;
    const price = await priceSetter();
    price(2);
    answer = (request) => {
      if (shotOf(request) === 5) return { type: "reset" };
      if (shotOf(request) === 10) price(3);
      return reading(request);
    };
    await expect(deconstruct({}, { concurrency: 1 })).rejects.toThrow("price-changed");
    expect(sent()).toEqual(upTo(10));
    const resume = await resumeButton();
    expect(resume.label).toBe("继续拆 3 镜 · 约 9 积分");
    expect(resume.warning).toBe("其中 1 镜上次没等到回话，可能已经扣过");
    answer = reading;
    await deconstruct({}, { concurrency: 1, resumeQuoteId: resume.resumeQuoteId });
    expect(sent()).toEqual([1, 2, 3, 4, 5, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(cards()).toHaveLength(0);
  });

  it("价和镜数相同也不能复用先前的点击：另一窗口已发出、答复丢失，原报价必须刷新", async () => {
    stand.shots = 1;
    (await priceSetter())(2);
    const first = await resumeButton();
    expect(first.warning).toBeFalsy();
    answer = () => ({ type: "reset" });
    await deconstruct();
    expect(sent()).toEqual([1]);
    const failure = await deconstruct({}, { resumeQuoteId: first.resumeQuoteId }).catch((error: Error) => error);
    expect(sent()).toEqual([1]);
    expect(failure).toMatchObject({ message: expect.stringContaining("price-changed") });
    const next = await resumeButton();
    expect(next.label).toBe(first.label);
    expect(next.resumeQuoteId).not.toEqual(first.resumeQuoteId);
    expect(next.warning).toBe("其中 1 镜上次没等到回话，可能已经扣过");
  });

  it("点前有一镜已经拿到回话，剩下那些按原价继续，无须再确认，也不重复发", async () => {
    (await priceSetter())(2);
    const first = await resumeButton();
    await deconstruct({}, { shotIndexes: [2] });
    expect(sent()).toEqual([2]);
    const result = await deconstruct({}, { resumeQuoteId: first.resumeQuoteId });
    expect(result.failedShotIndexes).toEqual([]);
    expect(sent()).toEqual([1, 2, 3]);
    expect(cards()).toHaveLength(0);
  });

  it("点之前同一份请求只降了价，不拦住继续", async () => {
    const price = await priceSetter();
    price(3);
    const first = await resumeButton();
    price(2);
    await deconstruct({}, { resumeQuoteId: first.resumeQuoteId });
    expect(sent()).toEqual([1, 2, 3]);
    expect(cards()).toHaveLength(0);
  });

  it("上次明确拒绝的镜不用提醒，未知结果逐镜算，不能把转写也写成一镜", async () => {
    stand.audio = true;
    answer = (request) => shotOf(request) === 2 ? reply.http(400, { error: { message: "invalid image" } }) : { type: "reset" };
    await deconstruct();
    const quote = await remainingQuote();
    expect(quote.shotCount).toBe(3);
    const button = deconstructionResumeAction(quote, "zh-CN", "credits", translate("zh-CN"));
    expect(button.warning).toContain("其中 2 镜上次没等到回话，可能已经扣过");
    expect(button.warning).toContain("转写");
    const english = deconstructionResumeAction(quote, "en", "credits", translate("en"));
    expect(english.warning).toContain("2 shots");
    expect(english.warning).toContain("transcription");
    expect(sent()).toEqual(upTo(3, true));
  });

  it("上次断线后重发被明确拒绝，再涨价不能抹掉最初的不确定结果", async () => {
    stand.shots = 12;
    const price = await priceSetter();
    price(2);
    answer = (request) => {
      if (shotOf(request) === 5) return { type: "reset" };
      if (shotOf(request) === 10) price(3);
      return reading(request);
    };
    await expect(deconstruct({}, { concurrency: 1 })).rejects.toThrow("price-changed");
    const first = await resumeButton();
    expect(first.warning).toContain("1 镜");
    answer = (request) => {
      if (shotOf(request) === 5) return reply.http(400, { error: { message: "invalid image" } });
      if (shotOf(request) === 11) price(4);
      return reading(request);
    };
    await expect(deconstruct({}, { concurrency: 1, resumeQuoteId: first.resumeQuoteId })).rejects.toThrow("price-changed");
    const second = await resumeButton();
    expect(second.label).toBe("继续拆 2 镜 · 约 8 积分");
    expect(second.warning).toBe(first.warning);
    expect(sent()).toEqual([1, 2, 3, 4, 5, 5, 6, 7, 8, 9, 10, 11]);
    answer = reading;
    await deconstruct({}, { resumeQuoteId: second.resumeQuoteId });
    expect(sent()).toEqual([1, 2, 3, 4, 5, 5, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect((await resumeButton()).warning).toBeFalsy();
  });

  it("转写也计入总价但不算一镜，已拿到字幕的下一批只报画面", async () => {
    stand.audio = true;
    const price = await priceSetter();
    price(2);
    price(5, "speech");
    const first = await resumeButton();
    expect(first.label).toBe("继续拆 3 镜 · 约 11 积分");
    answer = (request) => isSpeech(request) ? SPOKEN : reply.text("unreadable");
    await deconstruct({}, { resumeQuoteId: first.resumeQuoteId });
    expect(sent()).toEqual(upTo(3, true));
    expect((await resumeButton()).label).toBe("继续拆 3 镜 · 约 6 积分");
  });

  it("全未知不写零，只有本地任务不印价", async () => {
    expect((await resumeButton()).label).toBe("继续拆 3 镜 · 价未知");
    const totals = priceTotalsForDisplay([{ vendorKey: "offline", price: { kind: "local", origin: "local", unit: "usd", usd: 0, source: "offline" } }]);
    const quote = { quoteId: "local", shotCount: 1, totals };
    expect(deconstructionResumeAction(quote, "en", "credits", translate("en")).label).toBe("Resume 1 shot");
    expect(sent()).toEqual([]);
  });

  it("继续拆带来的报价已失效：即使不用弹卡，也不能按新价发出第一单", async () => {
    const price = await priceSetter();
    price(2);
    const clicked = { resumeQuoteId: "superseded", concurrency: 1 };
    price(3);
    const failure = await deconstruct({}, clicked).catch((error: Error) => error);
    expect(sent()).toEqual([]);
    expect(failure).toMatchObject({ message: expect.stringContaining("price-changed") });
    expect(cards()).toHaveLength(0);
  });

  it.each([2, undefined])("卡还开着时改了目录价（原价 %s）：一单都不发，整件停下说清为什么", async (previous) => {
    const price = await priceSetter();
    if (previous !== undefined) price(previous);
    stand.whileAsking = () => { price(9); };
    await expect(deconstruct({ origin: { kind: "remote" } })).rejects.toThrow("price changed");
    expect(sent()).toEqual([]);
    // 按新价再点一次：照常三镜各一次。
    stand.whileAsking = null;
    await deconstruct({ origin: { kind: "remote" } });
    expect(sent()).toEqual([1, 2, 3]);
  });

  it("首拆：按钮上读一镜 2，切镜时同一型号改成 9，一单不发；按新估价再点才发，切出几镜都不再问", async () => {
    const price = await priceSetter();
    price(2);
    const shown = await estimate();
    expect(shown).toMatchObject({ vision: { ...VISION, price: { credits: 2 } }, transcribe: { ...SPEECH, price: null } });
    stand.whileProbing = () => price(9);
    await expect(deconstruct({}, { resumeQuoteId: shown.quoteId })).rejects.toThrow("price-changed");
    expect(sent()).toEqual([]);
    Object.assign(stand, { whileProbing: null, shots: 5, audio: true });
    const fresh = await estimate();
    await deconstruct({}, { resumeQuoteId: fresh.quoteId });
    expect(sent()).toEqual(upTo(5, true));
    expect(cards()).toEqual([]);
  });

  it("首拆：没价也认按钮上那一家；切镜时推荐换了渠道，一单不发", async () => {
    const second = await startTextUpstream("openai-compatible", reading);
    try {
      const { upsertRendererCatalogVendor, upsertRendererCatalogModel } = await setting();
      const other = { vendorKey: "replacement-reader", modelKey: VISION.modelKey };
      upsertRendererCatalogVendor({ key: other.vendorKey, name: "Replacement", enabled: true, authType: "none", providerKind: "openai-compatible", baseUrlHint: second.baseURL });
      upsertRendererCatalogModel({ ...VISION, kind: "text", enabled: true, meta: { supportsImageInput: true, autoImageReader: true } });
      upsertRendererCatalogModel({ ...other, kind: "text", enabled: true, meta: { supportsImageInput: true } });
      const preferred = { vision: undefined, visionPreferred: VISION };
      const shown = await estimate(preferred);
      expect(shown.vision).toEqual({ ...VISION, price: null });
      stand.whileProbing = () => upsertRendererCatalogModel({ ...VISION, kind: "text", enabled: false });
      await expect(deconstruct({}, { ...preferred, resumeQuoteId: shown.quoteId })).rejects.toThrow("price-changed");
      expect(sent()).toEqual([]);
      expect(second.requests).toEqual([]);
      stand.whileProbing = null;
      await deconstruct({}, { ...preferred, resumeQuoteId: (await estimate(preferred)).quoteId });
      expect(second.requests).toHaveLength(3);
      expect(cards()).toEqual([]);
    } finally { await second.close(); }
  });

  it("递进来的帧不是这个项目刚抽的：不发", async () => {
    const batch = await batchOf(new AbortController().signal);
    expect(await batch.readShot(1, ["https://elsewhere.example/a.png"])).toMatchObject({ kind: "not-accepted" });
    expect(batch.broken).toBeInstanceOf(Error);
    expect(sent()).toEqual([]);
  });
});

// 拆解表顶上那一行和这里用同一个翻法（describeSurfaceFailure）；报错过一遍主进程边界，只剩一句话。
describe("没拆成：屏上说的是真原因，不说「检查源素材」", () => {
  type Payload = Parameters<typeof deconstruct>[1];
  const cases: Array<[string, () => Promise<Payload | void>, [string, string], [string, string]]> = [
    ["那家供应商停用了", async () => { (await setting()).upsertRendererCatalogVendor({ key: "reader", enabled: false }); },
      ["reader 已停用", "到模型接入把它打开"], ["reader is turned off", "Turn it on in model access"]],
    ["没填密钥", async () => { (await setting()).upsertRendererCatalogVendor({ key: "reader", authType: "bearer" }); },
      ["Reader 没连上", "到模型接入填上密钥"], ["Reader isn’t connected", "Add the key in model access"]],
    ["选的模型看不了图", async () => { (await setting()).upsertRendererCatalogModel({ ...VISION, kind: "text", meta: { supportsImageInput: false } }); },
      ["eyes-1 看不了图", "在拆解表下面换一个能读图的"], ["eyes-1 can’t read images", "Pick one that can below the breakdown table"]],
    ["一个能读图的都没有", async () => { (await setting()).upsertRendererCatalogModel({ ...VISION, kind: "text", meta: { supportsImageInput: false } }); return { vision: undefined }; },
      ["还没有能读图", "到模型接入打开一个"], ["No model can read images", "Turn one on in model access"]],
    ["选的转写模型不会转写", async () => { stand.audio = true; return { transcribe: MUTE }; },
      ["mute-1 听不了对白", "在拆解表下面换一个能转写的"], ["mute-1 can’t transcribe speech", "Pick one that can below the breakdown table"]],
    ["开拆以后价变了", async () => { const price = await priceSetter(); price(2); stand.whileAsking = () => price(9); },
      ["报价变了", "已经读到的不会重读"], ["The estimate changed", "what was already read is kept"]],
  ];
  it.each(cases)("%s", async (_name, arrange, zh, en) => {
    const payload = await arrange();
    const raw = await deconstruct({ origin: { kind: "remote" } }, payload || {}).then(() => "", (error: Error) => `Error invoking remote method 'nomi:video:deconstruct': ${error}`);
    for (const [language, [reason, hint]] of [["zh-CN", zh], ["en", en]] as const) {
      await i18n.changeLanguage(language);
      const shown = describeSurfaceFailure(raw);
      expect(shown.reason).toContain(reason);
      expect(shown.hint).toContain(hint);
    }
    expect(sent()).toEqual([]);
  });
  afterEach(() => i18n.changeLanguage("zh-CN"));

  it("画面拆好了、没有能转写的模型：说的是对白缺什么", async () => {
    stand.audio = true;
    (await setting()).upsertRendererCatalogModel({ ...SPEECH, kind: "audio", enabled: false });
    const table = await deconstruct();
    expect(table.shots.map((shot) => shot.visual)).toEqual(upTo(3).map((nth) => `第 ${nth} 镜`));
    expect(describeSurfaceFailure(table.failureReason ?? "").reason).toContain("没有能转写对白的模型");
  });
});

describe("断了重来，不重买", () => {
  it("读到一半软件被强退：重开后只发没读到的那几镜，字幕也不再买", async () => {
    Object.assign(stand, { shots: 6, audio: true });
    answer = (request) => isSpeech(request) ? SPOKEN : shotOf(request) > 4 ? { type: "silent" } : reading(request);
    void deconstruct().catch(() => undefined);
    await vi.waitFor(() => expect(sent()).toEqual(upTo(6, true)), 20_000);
    await vi.waitFor(() => expect(fs.existsSync(path.join(stand.projectDir, ".nomi", "cache", "transcripts"))).toBe(true));

    vi.resetModules();
    vendor.requests.length = 0;
    answer = reading;
    const table = await deconstruct({ origin: { kind: "remote" } });
    expect(sent()).toEqual([5, 6]);
    expect(cards().at(-1)).toMatchObject({ callCount: 2, shotCount: 2 });
    expect(table.shots.map((shot) => shot.visual)).toEqual(upTo(6).map((nth) => `第 ${nth} 镜`));
    expect(table.shots[0].dialogue).toBe("你好");

    // 全读过了：没有要花钱的事，不来问，也不发。
    const asked = cards().length;
    await deconstruct({ origin: { kind: "remote" } });
    expect(cards()).toHaveLength(asked);
    expect(sent()).toEqual([5, 6]);
  });

  it("字幕没能存进项目：这次照样有对白，下次也不再转写", async () => {
    Object.assign(stand, { shots: 1, audio: true });
    fs.mkdirSync(path.join(stand.projectDir, ".nomi", "cache"), { recursive: true });
    fs.writeFileSync(path.join(stand.projectDir, ".nomi", "cache", "transcripts"), "in the way");
    expect((await deconstruct()).shots[0].dialogue).toBe("你好");
    vi.resetModules();
    expect((await deconstruct()).shots[0].dialogue).toBe("你好");
    expect(sent()).toEqual([0, 1]);
  });

  it("模型答了但读不出来的那一镜：下次重发，也算进报价；读到的不重发", async () => {
    answer = (request) => shotOf(request) === 2 ? reply.text("我看不清") : reading(request);
    expect(await deconstruct()).toMatchObject({ failedShotIndexes: [2] });
    answer = reading;
    expect(await deconstruct({ origin: { kind: "remote" } })).toMatchObject({ failedShotIndexes: [] });
    expect(cards()).toMatchObject([{ callCount: 1, shotCount: 1 }]);
    expect(sent()).toEqual([1, 2, 2, 3]);
  });

  it("点名重拆一镜：读到过也重读那一镜，别的不动", async () => {
    await deconstruct();
    await deconstruct({}, { shotIndexes: [2] });
    expect(sent()).toEqual([1, 2, 2, 3]);
  });

  it("已有时段单镜重读不重扫整片，不生成或覆盖全片统计", async () => {
    const detector = vi.mocked(detectShotCuts);
    detector.mockClear();
    const result = await deconstruct({}, { shotIndexes: [8], retryShotRange: { startSeconds: 4, endSeconds: 6 } });
    expect(detector).not.toHaveBeenCalled();
    expect(result).toMatchObject({ retryShot: true, shots: [{ index: 8, startSeconds: 4, endSeconds: 6 }] });
    expect(result).not.toHaveProperty("cutCoverage");
    expect(sent()).toEqual([8]);
  });

  it.each([false, true])("旧表重读按保存区间抽帧，只买这一镜，不把全片对白归进来（已有转写 %s）", async (warm) => {
    stand.audio = true;
    if (warm) {
      expect((await deconstruct()).shots[0].dialogue).toBe("你好");
      vendor.requests.length = 0;
    }
    // 这条 6 秒视频原来只在 4 秒切开，现在多了 2 秒一刀。旧第 2 镜的中点是 5 秒，新第 2 镜是 3 秒。
    const payload = { shotIndexes: [2], retryShotRange: { startSeconds: 4, endSeconds: 6 } };
    const result = await deconstruct({ origin: { kind: "remote" } }, payload);
    expect(sent()).toEqual([2]);
    expect(cards()).toMatchObject([{ callCount: 1, legs: [{ role: "vision" }] }]);
    expect(JSON.stringify(vendor.requests[0]!.body)).toMatch(/4\.0s[-–]6\.0s/);
    expect(result.shots).toMatchObject([{ index: 2, ...payload.retryShotRange, dialogue: "", carriedOver: false }]);
    expect(result.shots[0]!.sourceFrameUrl).toMatch(/\/frame-3\.png$/);
  });

  it("旧表重读的区间越界或关联多镜时，报价和发送都不发生", async () => {
    stand.say = false;
    for (const payload of [
      { shotIndexes: [2], retryShotRange: { startSeconds: 4, endSeconds: 7 } },
      { shotIndexes: [1, 2], retryShotRange: { startSeconds: 4, endSeconds: 6 } },
    ]) {
      await expect(deconstruct({ origin: { kind: "remote" } }, payload)).rejects.toThrow();
      expect(cards()).toHaveLength(0);
      expect(sent()).toHaveLength(0);
    }
  });

  it("片子换过内容：每镜都是新的一单", async () => {
    await deconstruct();
    file("film.mp4", Buffer.from("another film"));
    await deconstruct();
    expect(sent()).toEqual([1, 1, 2, 2, 3, 3]);
  });
});

describe("点停与连点", () => {
  it("拆解报价未答就停止：只撤这一问，不等用户点，迟到的同意不发单", async () => {
    stand.shots = DECONSTRUCT_ASK_ABOVE_CALLS + 1;
    const stop = new AbortController();
    let answerLater: ((value: unknown) => void) | undefined;
    const ask = vi.spyOn(bridge, "requestRendererDecision")
      .mockImplementationOnce(() => new Promise((resolve) => { answerLater = resolve; }))
      .mockResolvedValueOnce({ ok: true });
    const ended = deconstruct({ signal: stop.signal }).then(() => null, (error: unknown) => error);
    try {
      await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1), 20_000);
      const [channel, card] = ask.mock.calls[0]!;
      expect(channel).toBe("spend.confirm");
      const { quote: { quoteId } } = card as { quote: { quoteId: string } };
      expect(quoteId).toBeTruthy();
      stop.abort();
      await vi.waitFor(() => expect(ask).toHaveBeenNthCalledWith(2, "generation.gate.withdraw", { challengeId: quoteId }));
      await expect(ended).resolves.toMatchObject({ name: "DeconstructCancelledError" });
    } finally {
      stop.abort();
      answerLater?.({ confirmed: true });
      await ended;
      ask.mockRestore();
    }
    expect(sent()).toEqual([]);
  });

  it("连点两下：每镜还是只发一次，两边都拿到结果", async () => {
    const tables = await Promise.all([deconstruct(), deconstruct()]);
    expect(tables).toMatchObject([{ failedShotIndexes: [] }, { failedShotIndexes: [] }]);
    expect(sent()).toEqual([1, 2, 3]);
  });

  it("点停：没发的都不发，已经发出去的照记；再点只发剩下的", async () => {
    stand.shots = 6;
    const stop = new AbortController();
    answer = (request) => ({ type: "stream", steps: [{ kind: "text", text: JSON.stringify({ visual: `第 ${shotOf(request)} 镜` }), afterMs: 200 }, { kind: "finish" }] });
    const first = deconstruct({ signal: stop.signal });
    await vi.waitFor(() => expect(sent()).toEqual(upTo(4)), 20_000);
    stop.abort();
    await expect(first).rejects.toMatchObject({ name: "DeconstructCancelledError" });
    expect(sent()).toEqual(upTo(4));
    await deconstruct();
    expect(sent()).toEqual(upTo(6));
  });

  it("停下马上重来，搭上的那一单其实没发出去：自己发一次，不把「没发」当结果", async () => {
    const stop = new AbortController();
    const [stopped, again] = [await batchOf(stop.signal), await batchOf(new AbortController().signal)];
    const frames = [file("frame-1.png", stand.png)];
    const first = stopped.readShot(1, frames);
    const second = again.readShot(1, frames);
    stop.abort();
    expect((await first).kind).toBe("not-accepted");
    expect((await second).kind).toBe("answered");
    expect(sent()).toEqual([1]);
  });
});

describe("说给他听的", () => {
  it("进度只有一行：读到第几镜；项目里不冒出一堆任务，项目文件一个字节不变", async () => {
    stand.audio = true;
    const projectFiles = () => fs.readdirSync(stand.projectDir).filter((name) => name.endsWith(".json")).map((name) => fs.readFileSync(path.join(stand.projectDir, name), "utf8"));
    const before = projectFiles();
    const said: string[] = [];
    await deconstruct({ onPhase: (_phase, detail) => { if (detail) said.push(detail); } });
    expect(said).toEqual([1, 2, 3].map((nth) => `读到第 ${nth} 镜，共 3 镜`));
    expect(projectFiles()).toEqual(before);
    expect(fs.existsSync(path.join(stand.projectDir, ".nomi", "runs"))).toBe(false);
  });

  it("边读边报：先摆出切好的几镜，读回一镜报一镜，再报台词——和最后那张表是同一份", async () => {
    stand.audio = true;
    const told: DeconstructionReading[] = [];
    const { shots } = await deconstruct({ onReading: (reading) => told.push(reading) });
    expect(told[0]).toEqual({ cut: [1, 2, 3].map((index) => ({ index, startSeconds: index * 2 - 2, endSeconds: index * 2 })) });
    const facts = ({ visual, shotSize, sourceFrameUrl }: DeconstructionShot) => ({ visual, shotSize, sourceFrameUrl });
    const reported = told.flatMap((reading) => "shot" in reading ? [reading.shot] : []).sort((a, b) => a.index - b.index);
    expect(reported.map(facts)).toEqual(shots.map(facts));
    expect(told.flatMap((reading) => "lines" in reading ? reading.lines : [])).toContainEqual({ index: 1, text: "你好" });
  });

  it.each<[string, UpstreamReply, string]>([
    ["发出去以后断了：说清可能已经扣过一次", { type: "reset" }, "可能已经扣过一次"],
    ["供应商当场拒了：只有它的原话，不说可能扣过", reply.http(400, { error: { message: "image too small" } }), "image too small"],
    ["供应商说太忙：原话落在那一镜，由他点重试，不自己再发", reply.http(429, { error: { message: "slow down" } }, { "retry-after-ms": "1" }), "slow down"],
  ])("%s", async (_name, vendorReply, words) => {
    stand.shots = 1;
    answer = () => vendorReply;
    const [shot] = (await deconstruct()).shots;
    expect(shot.failureReason).toContain(words);
    expect(shot.failureReason!.includes("可能已经扣过一次")).toBe(words === "可能已经扣过一次");
    expect(sent()).toEqual([1]);
  });

  it("片子里没人说话：照转写那句原话说，不说成「没等到结果」", async () => {
    Object.assign(stand, { shots: 1, audio: true });
    answer = (request) => isSpeech(request) ? reply.http(200, { text: "", segments: [] }) : reading(request);
    expect((await deconstruct()).failureReason).toBe(desktopT("transcribe.noText"));
  });
});
