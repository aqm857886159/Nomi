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
import { replaceCustomCapabilityContractMeta } from "./shared/modelArchetypes";
import type { GenerationCanvasNode } from "../src/workbench/generationCanvas/model/generationCanvasTypes";
import { buildCatalogTaskRequest } from "../src/workbench/generationCanvas/runner/catalogTaskActions";
import { resolveGenerationReferences } from "../src/workbench/generationCanvas/runner/generationReferenceResolver";
import { LOCAL_ONLY_ADMISSION } from "./productionRun/runApprovedAdmission";
import { approvedSend } from "./tasks/approvedRunTestUtils";
import { runTask } from "./runtime";

// 域单测的 fetch 替身不做重定向。这里单独走真实 appFetch、测试网络闸和回环套接字。
vi.unmock("./appFetch");
beforeAll(async () => {
  const fakeSession = { setProxy: async () => undefined } as unknown as Session;
  await applySystemProxy(fakeSession, { mode: "off", customUrl: "" });
});

describe("多参考落格和本机回环", () => {
  const origin = "https://references.example.test";
  const frame = "https://assets.example.test/frame.png";
  const cast = "https://assets.example.test/cast.png";
  const source = "https://assets.example.test/source.mp4";
  const clip = "https://assets.example.test/clip.mp4";
  const recordInputs = "await request({ method: 'POST', url: '/manual', body: { source: params.video_url, first: references.firstFrame, images: references.images, videos: references.videos, media: params.media } }); return 'data:video/mp4;base64,eA=='";
  const requests: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  let server: ReturnType<typeof createServer>;

  beforeEach(async () => {
    requests.length = 0;
    server = createServer(async (req, res) => {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const received = { method: req.method || "", path: req.url || "", body: JSON.parse(raw || "{}") };
      requests.push(received);
      console.log("367-local", JSON.stringify(received));
      res.setHeader("Content-Type", "application/json");
      const reply = req.method === "GET" ? { status: "succeeded", video_url: "https://assets.example.test/output.mp4" }
        : req.url === "/chat/completions" ? { choices: [{ message: { content: cast } }] }
        : req.url === "/images/generations" ? { data: [{ url: cast }] } : { id: "local" };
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

  function setup(
    slots: Array<{ kind: string; min: number; max: number; label: string }>,
    { script = recordInputs, flat = false, kind = "video" }: { script?: string; flat?: boolean; kind?: "image" | "video" } = {},
  ) {
    const vendorKey = "custom-script-local-roles";
    const modelKey = "motion/roles";
    const taskKind = kind === "video" ? "image_to_video" : "image_edit";
    const meta = { customCapabilityContract: {
      version: 1, kind, defaultModeId: "manual", transportTaskKind: taskKind,
      modes: [{ id: "manual", intent: kind === "video" ? "character" : "edit", vendorTerm: "多参考", hint: "动作", slots, params: [], promptRequired: true,
        ...(flat ? { combineSlotsInto: { key: "media", flat: true } } : {}) }],
    } };
    const world = buildWorld({
      builtinSeeds: false,
      projects: [],
      catalog: {
        vendors: [{ key: vendorKey, name: "Loopback", baseUrlHint: origin, authType: "none", enabled: true, meta: { customCallOnly: true } }],
        models: [{ vendorKey, modelKey, labelZh: "Motion", kind, enabled: true, meta, customCall: { script } }],
      },
    });
    const restore = world.activate();
    onTestFinished(() => {
      restore();
      world.cleanup();
    });
    const target: GenerationCanvasNode = {
      id: "target", kind, title: "target", prompt: "move", position: { x: 0, y: 0 },
      meta: replaceCustomCapabilityContractMeta({ modelVendor: vendorKey, modelKey }, meta),
    };
    const run = (extras: Record<string, unknown>, grant = true) => {
      const payload = { vendor: vendorKey, request: {
        kind: taskKind, prompt: "move", extras: { ...extras, modelKey, nodeId: target.id },
      } };
      return grant ? runTask(...approvedSend(payload)) : runTask(payload, LOCAL_ONLY_ADMISSION);
    };
    const send = (uploads: Record<string, unknown>, inputs: Array<[string, "image" | "video", "reference" | "first_frame" | "last_frame"]>) => {
      const node = { ...target, meta: { ...target.meta, ...uploads } };
      const sources = inputs.map(([url, type], i): GenerationCanvasNode => ({
        ...target, id: "input" + i, kind: type, meta: {}, result: { id: "result" + i, type, url, createdAt: 0 },
      }));
      const edges = sources.map((item, order) => ({ id: "edge" + order, source: item.id, target: node.id, order, mode: inputs[order]![2] }));
      const references = resolveGenerationReferences(node, { nodes: [...sources, node], edges });
      const { request } = buildCatalogTaskRequest(node, { references });
      return run(request.extras || {});
    };
    return { send, run };
  }

  const images = { kind: "image_ref", min: 0, max: 3, label: "参考图" };
  const videos = { kind: "video_ref", min: 0, max: 1, label: zhAssetLibrary.referenceVideo };
  const first = { kind: "first_frame", min: 1, max: 1, label: "首帧" };
  const videoTemplate = CUSTOM_CALL_TEMPLATES.find((template) => template.id === "submitPollVideo")!.script;

  it("本机金丝雀只发一份两图加一段视频", async () => {
    await setup([images, videos]).send({}, [[cast, "image", "reference"], [frame, "image", "reference"], [clip, "video", "reference"]]);
    expect(requests).toEqual([{ method: "POST", path: "/manual", body: { images: [cast, frame], videos: [clip] } }]);
  });

  it("补充反例 源视频上传与另一条参考视频边分别送达", async () => {
    const { send } = setup([{ kind: "source_video", min: 1, max: 1, label: "源视频" }, { ...videos, min: 1 }]);
    await send({ sourceVideoUrl: source }, [[clip, "video", "reference"]]);
    expect(requests.map((r) => r.body)).toEqual([{ source, images: [], videos: [clip] }]);
  });

  it("补充反例 首帧线不会覆盖另一张上传的参考图", async () => {
    const { send } = setup([first, { ...images, min: 1, max: 1 }]);
    await send({ referenceImageUrls: [cast] }, [[frame, "image", "first_frame"]]);
    expect(requests.map((r) => r.body)).toEqual([{ first: frame, images: [cast], videos: [] }]);
  });

  it("双图实收 首帧连线与两张上传图同一次送达", async () => {
    const scene = "https://assets.example.test/scene.png";
    await setup([first, images]).send({ referenceImageUrls: [cast, scene] }, [[frame, "image", "first_frame"]]);
    expect(requests).toEqual([{ method: "POST", path: "/manual", body: { first: frame, images: [cast, scene], videos: [] } }]);
  });

  it("双图实收 首尾帧连线与两张上传图同一次送达", async () => {
    const end = "https://assets.example.test/end.png";
    const scene = "https://assets.example.test/scene.png";
    const last = { kind: "last_frame", min: 1, max: 1, label: "尾帧" };
    const script = "await request({ method: 'POST', url: '/manual', body: { first: references.firstFrame, last: references.lastFrame, images: references.images } }); return 'data:video/mp4;base64,eA=='";
    await setup([first, last, images], { script }).send({ referenceImageUrls: [cast, scene] }, [
      [frame, "image", "first_frame"], [end, "image", "last_frame"],
    ]);
    expect(requests).toEqual([{ method: "POST", path: "/manual", body: { first: frame, last: end, images: [cast, scene] } }]);
  });

  it("补充反例 一张首帧不能兼作另一张必需图", async () => {
    const { send } = setup([first, { ...images, min: 1, max: 1 }]);
    await expect(send({}, [[frame, "image", "first_frame"]])).rejects.toMatchObject({ code: "mode_input_missing" });
    expect(requests).toHaveLength(0);
  });

  it("补充反例 没有独立首帧格时首帧线仍进入参考图", async () => {
    await setup([images]).send({}, [[frame, "image", "first_frame"]]);
    expect(requests.map((r) => r.body.images)).toEqual([[frame]]);
  });

  it.each([true, false])("补充反例 仅能送首帧的原样模板不能吞掉图和视频，授权 %s", async (grant) => {
    const { run } = setup([images, videos], { script: videoTemplate });
    await expect(run({ referenceImages: [cast], referenceVideoUrls: [clip] }, grant)).rejects.toMatchObject({ refusalCode: "reference-unsendable" });
    expect(requests).toHaveLength(0);
  });

  it("补充反例 原样生图模板没有参考输入时不得吞掉图", async () => {
    const script = CUSTOM_CALL_TEMPLATES.find((item) => item.id === "openaiImage")!.script;
    await expect(setup([images], { script, kind: "image" }).run({ referenceImages: [frame] })).rejects.toMatchObject({ refusalCode: "reference-unsendable" });
    expect(requests).toHaveLength(0);
  });

  it("补充反例 原样多模态改图模板仍能送齐两张图", async () => {
    const script = CUSTOM_CALL_TEMPLATES.find((item) => item.id === "chatMultimodalEdit")!.script;
    await setup([images], { script, kind: "image" }).run({ referenceImages: [frame, cast] });
    expect(requests).toMatchObject([{ method: "POST", path: "/chat/completions", body: { messages: [{ role: "user", content: [
      { type: "text" }, { type: "image_url", image_url: { url: frame } }, { type: "image_url", image_url: { url: cast } },
    ] }] } }]);
  });

  it("补充反例 原样模板的独立首帧仍会提交且轮询", async () => {
    await setup([first], { script: videoTemplate }).send({}, [[frame, "image", "first_frame"]]);
    expect(requests).toMatchObject([
      { method: "POST", path: "/video/generations", body: { image_url: frame } },
      { method: "GET", path: "/video/generations/local" },
    ]);
  });

  it.each([{ other: [cast] }, { other: [cast, frame] }, { other: ["https://assets.example.test/c.png", "https://assets.example.test/d.png"] }])("补充反例 冲突的两份地址不得按较长者放行 $other", async ({ other }) => {
    const { run } = setup([{ ...images, min: 2 }]);
    await expect(run({ referenceImages: [frame, cast], referenceImageUrls: other }, false)).rejects.toMatchObject({ refusalCode: "reference-unsendable" });
    expect(requests).toHaveLength(0);
  });

  it("补充反例 手填方式没声明视频时拒绝额外视频", async () => {
    await expect(setup([images]).run({ referenceImages: [cast], referenceVideoUrls: [clip] }, false)).rejects.toMatchObject({ refusalCode: "reference-unsendable" });
    expect(requests).toHaveLength(0);
  });

  it("补充反例 相同两份地址计一次并原序送达", async () => {
    await setup([{ ...images, min: 2, max: 2 }]).run({ referenceImages: [frame, cast], referenceImageUrls: [frame, cast] });
    expect(requests.map((r) => r.body.images)).toEqual([[frame, cast]]);
  });

  it("补充反例 合并的两图不会被判成两段视频", async () => {
    await setup([images, videos], { flat: true }).send({ referenceImageUrls: [frame, cast] }, []);
    expect(requests.map((r) => r.body)).toEqual([{ images: [frame, cast], videos: [], media: [frame, cast] }]);
  });

  it("补充反例 合并的一张图不能满足必需视频", async () => {
    const { send } = setup([images, { ...videos, min: 1 }], { flat: true });
    await expect(send({ referenceImageUrls: [frame] }, [])).rejects.toMatchObject({ code: "mode_input_missing" });
    expect(requests).toHaveLength(0);
  });

  it("补充反例 直调只有混合地址且来源不明时拒发", async () => {
    await expect(setup([images, videos], { flat: true }).run({ media: [frame] }, false)).rejects.toMatchObject({ refusalCode: "reference-unsendable" });
    expect(requests).toHaveLength(0);
  });
});
