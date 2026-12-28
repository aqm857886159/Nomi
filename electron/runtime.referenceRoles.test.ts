// Fixture user accepts the quote card; the real taskSpend guard still runs.
vi.mock("./capabilityCore/rendererBridge", () => ({
  requestRendererDecision: vi.fn(async (operation: string) => {
    if (operation !== "spend.confirm") throw new Error(`Unexpected renderer operation: ${operation}`);
    return { confirmed: true };
  }),
  requestRenderer: vi.fn(async (operation: string) => {
    throw new Error(`Spend confirmation must not use the timeout-bound bridge: ${operation}`);
  }),
}));

vi.mock("electron", () => ({
  app: {
    getPath: () => String(process.env.NOMI_SETTINGS_DIR),
    getAppPath: () => process.cwd(),
  },
  ipcMain: { on: () => undefined, handle: () => undefined, removeHandler: () => undefined },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString(),
  },
}));

import { createServer } from "node:http";
import type { Session } from "electron";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { zhAssetLibrary } from "../src/i18n/locales/assetLibrary";
import { guardTestNetworkUrl, TestNetworkBlockedError } from "./testNetworkGuard";
import { applySystemProxy } from "./systemProxy";
import { CUSTOM_CALL_TEMPLATES } from "./catalog/customCallContract";
import { buildWorld } from "../tests/world";
import { admitApprovedRequest, approvedRequestDigest, type TaskCharge } from "./productionRun/runApprovedAdmission";
import { runTask } from "./runtime";

// 域单测的 fetch 替身不做重定向。这里单独走真实 appFetch、测试网络闸和回环套接字。
vi.unmock("./appFetch");
beforeAll(async () => {
  const fakeSession = { setProxy: async () => undefined } as unknown as Session;
  await applySystemProxy(fakeSession, { mode: "off", customUrl: "" });
});

describe("手填脚本角色与发送形态", () => {
  const origin = "https://references.example.test";
  const frame = "https://assets.example.test/frame.png";
  const cast = "https://assets.example.test/cast.png";
  const clip = "https://assets.example.test/clip.mp4";
  const requests: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  let server: ReturnType<typeof createServer>;

  beforeEach(async () => {
    requests.length = 0;
    server = createServer(async (req, res) => {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const received = { method: req.method || "", path: req.url || "", body: JSON.parse(raw || "{}") };
      requests.push(received);
      console.log("367-roles", JSON.stringify(received));
      res.setHeader("Content-Type", "application/json");
      const reply = req.method === "GET" ? { status: "succeeded", video_url: "https://assets.example.test/output.mp4" }
        : req.url === "/upload" ? { url: frame } : { id: "local" };
      res.end(JSON.stringify(reply));
    });
    await new Promise<void>((resolve, reject) => {
      server.on("error", reject);
      server.listen({ port: 0, host: "127.0.0.1", exclusive: true }, resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No local test port");
    const to = "http://127.0.0.1:" + address.port;
    vi.stubEnv("NOMI_TEST_NETWORK_GUARD", "1");
    vi.stubEnv("NOMI_TEST_NETWORK_FIXTURE_ORIGINS", undefined);
    vi.stubEnv("NOMI_WALK_ALLOW_ORIGINS", undefined);
    vi.stubEnv("NOMI_WALK_NET_LOG", undefined);
    vi.stubEnv("NOMI_TEST_NETWORK_REDIRECTS", JSON.stringify([{ from: origin, to }]));
    expect(guardTestNetworkUrl(origin + "/manual")).toBe(to + "/manual");
    expect(() => guardTestNetworkUrl("https://other.example.test/manual")).toThrow(TestNetworkBlockedError);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  });

  const voice = "https://assets.example.test/voice.wav";
  const recordInputs = `await request({ method: "POST", url: "/manual", body: {
    references, internal: params.$nomiReferenceRoles, media: params.media, images: params.reference_image_urls, videos: params.reference_video_urls,
    audios: params.reference_audio_urls, first: params.first_frame_url, last: params.last_frame_url
  } }); return "data:video/mp4;base64,eA=="`;
  const images = { kind: "image_ref", min: 0, max: 3, label: "参考图" };
  const videos = { kind: "video_ref", min: 0, max: 1, label: zhAssetLibrary.referenceVideo };
  const first = { kind: "first_frame", min: 1, max: 1, label: "首帧", asArray: true };
  const videoTemplate = CUSTOM_CALL_TEMPLATES.find((template) => template.id === "submitPollVideo")!.script;
  const media = { key: "media" };
  const flat = { key: "reference_image_urls", flat: true };
  const still = { role: "reference_image", url: cast };
  const movie = { role: "reference_video", url: clip };

  function setup(slots: Record<string, unknown>[], combineSlotsInto?: { key: string; flat?: boolean }, script = recordInputs) {
    const vendorKey = "custom-script-role-view";
    const modelKey = "motion/role-view";
    const meta = { customCapabilityContract: {
      version: 1, kind: "video", defaultModeId: "manual", transportTaskKind: "image_to_video",
      modes: [{ id: "manual", intent: "character", vendorTerm: "多参考", hint: "动作", slots, params: [], promptRequired: true, combineSlotsInto }],
    } };
    const world = buildWorld({
      builtinSeeds: false, projects: [],
      catalog: {
        vendors: [{ key: vendorKey, name: "Loopback", baseUrlHint: origin, authType: "none", enabled: true, meta: { customCallOnly: true },
          assetIngestion: { strategy: "upload-url", endpoint: origin + "/upload", base64Field: "data", urlPath: "url", accepts: ["image"] } }],
        models: [{ vendorKey, modelKey, labelZh: "Motion", kind: "video", enabled: true, meta, customCall: { script } }],
      },
    });
    const restore = world.activate();
    onTestFinished(() => { restore(); world.cleanup(); });
    const spendGate = vi.fn<(charge: TaskCharge) => void>();
    const run = (extras: Record<string, unknown>, grant = true) => {
      const payload = { vendor: vendorKey, request: {
        kind: "image_to_video", prompt: "move", extras: { ...extras, modelKey, nodeId: "target" },
      } };
      return runTask(payload, admitApprovedRequest(approvedRequestDigest(payload), (charge) => {
        spendGate(charge);
        return grant;
      }));
    };
    return { run, spendGate };
  }

  it("回归 原样视频模板收到以数组发送的首帧", async () => {
    const { run, spendGate } = setup([first], undefined, videoTemplate);
    const result = await run({ firstFrameUrl: frame });
    expect(spendGate).toHaveBeenCalledTimes(1);
    expect(spendGate.mock.calls[0]![0].request.extras).not.toHaveProperty("$nomiReferenceRoles");
    expect(JSON.stringify(result.provenance)).not.toContain("$nomiReferenceRoles");
    expect(requests).toMatchObject([
      { method: "POST", path: "/video/generations", body: { image_url: frame } },
      { method: "GET", path: "/video/generations/local" },
    ]);
  });

  it("回归 标量视频与图片在脚本中各自保留", async () => {
    await setup([images, { ...videos, asArray: false }]).run({ referenceImages: [cast], referenceVideoUrls: [clip] });
    expect(requests.map((r) => r.body)).toEqual([{
      references: { images: [cast], videos: [clip], audios: [] }, images: [cast], videos: clip,
    }]);
  });

  it.each([{ pictures: [cast] }, { pictures: [] }])("回归 平铺合并键不能把视频算进图片 $pictures", async ({ pictures }) => {
    const urls = [...pictures, clip];
    await setup([images, videos], flat).run({ referenceImages: pictures, referenceVideoUrls: [clip], archetypeInput: { reference_image_urls: urls } });
    expect(requests.map((r) => r.body)).toEqual([{
      references: { images: pictures, videos: [clip], audios: [] }, images: urls, videos: [clip],
    }]);
  });

  it("回归 首尾帧数组和单值音频保留传输形态及本地化后的地址", async () => {
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    await setup([first, { ...first, kind: "last_frame", label: "尾帧" }, { ...videos, kind: "audio_ref", label: "音频", asArray: false }])
      .run({ firstFrameUrl: png, lastFrameUrl: cast, referenceAudioUrls: [voice] });
    expect(requests).toEqual([
      { method: "POST", path: "/upload", body: { data: png } },
      { method: "POST", path: "/manual", body: {
        first: [frame], last: [cast], audios: voice, references: { firstFrame: frame, lastFrame: cast, images: [], videos: [], audios: [voice] },
      } },
    ]);
  });

  it.each([
    { label: "未知角色", extras: { media: [still, { role: "video", url: clip }] } },
    { label: "嵌套未知角色", extras: { archetypeInput: { media: [still, { role: "wrong", url: clip }] } } },
    { label: "同一角色归属两类", extras: { media: [still] }, videoRole: still.role },
    { label: "缺少地址", extras: { media: [still, { role: movie.role }] } },
    { label: "空白地址", extras: { media: [still, { ...movie, url: "  " }] } },
    { label: "非数组", extras: { media: still } },
    { label: "非角色项", extras: { media: [still, clip] } },
    { label: "投影缺件", extras: { media: [still], referenceVideoUrls: [clip] } },
  ])("回归 授权前拦截 $label", async ({ extras, videoRole }) => {
    const { run, spendGate } = setup([images, { ...videos, roleName: videoRole }], media);
    await expect(run(extras, false)).rejects.toMatchObject({ refusalCode: "reference-unsendable" });
    expect(spendGate).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });

  it("对照 自定义角色名和多张同角色图片按声明及各自原序发出", async () => {
    const video = { ...movie, role: "video" };
    const pictures = [still, { ...still, url: frame }, still];
    await setup([images, { ...videos, roleName: video.role }], media).run({ media: [video, ...pictures] });
    expect(requests).toEqual([{ method: "POST", path: "/manual", body: {
      references: { images: [cast, frame, cast], videos: [clip], audios: [] },
      media: [...pictures, video], images: [cast, frame, cast], videos: [clip],
    } }]);
  });

  it.each([
    { label: "角色冲突", extras: { media: [still, movie], referenceImages: [frame] }, script: recordInputs },
    { label: "嵌套参数覆盖已核角色", extras: { archetypeInput: { media: [still], $nomiReferenceRoles: { video_ref: [clip] } } }, script: recordInputs },
    { label: "模板不读取视频", extras: { media: [movie] }, script: videoTemplate },
  ])("对照 $label 不能消费有效授权", async ({ extras, script }) => {
    const { run, spendGate } = setup([images, videos], media, script);
    await expect(run(extras)).rejects.toMatchObject({ refusalCode: "reference-unsendable" });
    expect(spendGate).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });
});
