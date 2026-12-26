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

// 第一闸、第三闸照常执行，只是记下它们收到的参数。
vi.mock("./catalog/taskParams", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./catalog/taskParams")>();
  return { ...actual, applyHeadlessParamDefaults: vi.fn(actual.applyHeadlessParamDefaults) };
});
vi.mock("./catalog/taskParamsGuard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./catalog/taskParamsGuard")>();
  return { ...actual, imageEditGuardRefusal: vi.fn(actual.imageEditGuardRefusal) };
});

/**
 * 运行时第一闸、第三闸拿到的模型身份必须带连接自己的 meta（2026-10-25 #1331 独立验收；2026-10-27 第一闸）。
 *
 * 型号名认不出的模型（自建中转、用户接入）只能靠 meta 认档案与自写能力合同：第三闸据此判哪些键是参考、
 * 拒发时怎么说下一步；第一闸（applyHeadlessParamDefaults）据此在出网前按合同声明的上限拒超量参考。
 * runtime.ts 把身份交给这两闸时若丢了 meta，清单那条路照样对，两闸却悄悄退回键名推断——这里锁的就是这根线。
 * 2026-10-27 之前第一闸只收 archetypeId（递给投影边界的是 `{ archetypeId }` 缩减对象），自写合同的上限进不来。
 */

let mockedUserDataRoot = "";
const tempRoots: string[] = [];

vi.mock("electron", () => ({
  app: {
    getPath: () => mockedUserDataRoot,
    getAppPath: () => process.cwd(),
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString(),
  },
}));

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listModelCatalogModels, readCatalog, upsertModelCatalogMapping, upsertModelCatalogModel, upsertModelCatalogVendor, upsertModelCatalogVendorApiKey } from "./catalog/catalogStore";
import { createCustomCallDraft, finalizeCustomCallDraft } from "./catalog/customCallDraft";
import { deriveModelListing } from "./catalog/modelCatalogListing";
import { toCatalogModelOptions } from "../src/config/modelOptionMappers";
import { NEWAPI_VIDEO_CREATE_OP } from "./catalog/newapiTransport";
import { replaceCustomCapabilityContractMeta } from "./shared/modelArchetypes";
import { createCapabilityContractDraft, createCapabilitySlotDraft, validateCapabilityContractDraft } from "../src/ui/onboarding/capabilityContractDraft";
import type { GenerationCanvasNode } from "../src/workbench/generationCanvas/model/generationCanvasTypes";
import { buildCatalogTaskRequest } from "../src/workbench/generationCanvas/runner/catalogTaskActions";
import { resolveGenerationReferences } from "../src/workbench/generationCanvas/runner/generationReferenceResolver";
import { classifyGenerationError } from "../src/workbench/observability/classifyError";
import i18n from "../src/i18n";
import { applyHeadlessParamDefaults } from "./catalog/taskParams";
import { imageEditGuardRefusal } from "./catalog/taskParamsGuard";
import { desktopT } from "./desktopStrings";
import { mintSpendGrant } from "./spendGrant";
import { PreSendError } from "./shared/generationDefiniteSendRefusal";
import { runTask } from "./runtime";

const META = { archetypeId: "rh-seedream-4.5" };

describe("runTask × 第三闸的模型身份", () => {
  beforeEach(() => {
    mockedUserDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "runtime-reference-selection-"));
    tempRoots.push(mockedUserDataRoot);
    vi.mocked(imageEditGuardRefusal).mockClear();
  });
  afterEach(() => {
    for (const dir of tempRoots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("型号名认不出、只靠 meta.archetypeId 认档案的模型：第三闸收到的身份带着这份 meta 和这次的 kind", async () => {
    upsertModelCatalogVendor({ key: "custom-ref", name: "Ref", baseUrlHint: "https://ref.example/v1", authType: "bearer", enabled: true });
    upsertModelCatalogVendorApiKey("custom-ref", { apiKey: "sk-ref-1", enabled: true });
    upsertModelCatalogModel({
      vendorKey: "custom-ref",
      modelKey: "relay-custom-edit",
      kind: "image",
      enabled: true,
      meta: META,
      customCall: { modes: { edit: { script: "return 'data:image/png;base64,eA=='" } } },
    });
    const grantId = mintSpendGrant({ nodeIds: ["n1"] });

    const result = await runTask({
      vendor: "custom-ref",
      request: {
        kind: "image_edit",
        prompt: "keep the subject",
        extras: {
          modelKey: "relay-custom-edit",
          nodeId: "n1",
          grantId,
          archetype: { id: META.archetypeId, modeId: "edit" },
          referenceImages: ["https://cdn.example.com/reference.png"],
        },
      },
    });

    expect(result.status).toBe("succeeded");
    const calls = vi.mocked(imageEditGuardRefusal).mock.calls;
    expect(calls).toHaveLength(1);
    // 第 7 个参数：交给第三闸的模型身份（selected）。
    expect(calls[0]?.[6]).toMatchObject({
      vendorKey: "custom-ref",
      modelKey: "relay-custom-edit",
      modelMeta: META,
      taskKind: "image_edit",
    });
  });
});

describe("runTask × 第一闸（applyHeadlessParamDefaults）：自写能力合同的参考上限在出网前拒", () => {
  const customCapabilityContract = {
    version: 1,
    kind: "video",
    defaultModeId: "references",
    transportTaskKind: "image_to_video",
    modes: [{
      id: "references", intent: "character", vendorTerm: "Multi reference", hint: "One to eight ordered reference images",
      promptRequired: true, transportTaskKind: "image_to_video",
      slots: [{ kind: "image_ref", label: "Reference images", min: 1, max: 8, inputKey: "image_urls", asArray: true }],
      params: [],
    }],
  };
  // 出网口换成进程内记账的 fetch（不出网、不花钱）；提交侧出站授权的 DNS 事实钉成「公网、无代理」（同 vendorHttp.test.ts）。
  const sent: Array<{ url: string; body: Record<string, unknown> }> = [];

  beforeEach(() => {
    mockedUserDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "runtime-first-gate-"));
    tempRoots.push(mockedUserDataRoot);
    sent.length = 0;
    vi.mocked(imageEditGuardRefusal).mockClear();
    vi.mocked(applyHeadlessParamDefaults).mockClear();
    // 上游回 400：只为数清「发没发、发了几张」，任务不进入轮询。
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(input instanceof Request ? input.url : input), body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
      return new Response(JSON.stringify({ error: { message: "fixture stops here" } }), { status: 400, headers: { "content-type": "application/json" } });
    }));
    upsertModelCatalogVendor({ key: "custom-relay", name: "Relay", baseUrlHint: "https://relay.example/v1", authType: "bearer", enabled: true });
    upsertModelCatalogVendorApiKey("custom-relay", { apiKey: "sk-relay-1", enabled: true });
    upsertModelCatalogModel({ vendorKey: "custom-relay", modelKey: "custom-video-v1", kind: "video", enabled: true, meta: { customCapabilityContract } });
    upsertModelCatalogMapping({
      id: "custom-relay-image_to_video", vendorKey: "custom-relay", modelKey: "custom-video-v1", taskKind: "image_to_video", name: "Custom references", enabled: true,
      create: { method: "POST", path: "/videos", body: { model: "{{model.modelKey}}", prompt: "{{request.prompt}}", image_urls: "{{request.params.image_urls}}" }, response_mapping: { task_id: "id" } },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const dir of tempRoots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  const run = (count: number) => runTask({
    vendor: "custom-relay",
    request: {
      kind: "image_to_video",
      prompt: "the same character walks in",
      extras: {
        modelKey: "custom-video-v1",
        nodeId: "n1",
        grantId: mintSpendGrant({ nodeIds: ["n1"] }),
        referenceImages: Array.from({ length: count }, (_, index) => `https://cdn.example/reference-${index + 1}.png`),
      },
    },
  });

  it("9 张参考：以「这个模型最多收 8张图片参考。」拒，上游一次都没收到", async () => {
    await expect(run(9)).rejects.toThrow(desktopT("modelConstraints.imageReferenceCapacity", { max: 8 }));
    expect(sent).toHaveLength(0);
    // 第一闸收到的就是这次连接的完整身份（带自写合同）。
    expect(vi.mocked(applyHeadlessParamDefaults).mock.calls[0]?.[1]).toMatchObject({
      vendorKey: "custom-relay", modelKey: "custom-video-v1", modelMeta: { customCapabilityContract }, taskKind: "image_to_video",
    });
  });

  it("阳性对照：8 张照常发出一次，请求体 image_urls 恰 8 张；第一闸与第三闸收到的是同一份身份", async () => {
    await run(8).catch(() => undefined);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body.image_urls).toHaveLength(8);
    const first = vi.mocked(applyHeadlessParamDefaults).mock.calls[0]?.[1];
    expect(first).toMatchObject({ modelMeta: { customCapabilityContract } });
    expect(vi.mocked(imageEditGuardRefusal).mock.calls[0]?.[6]).toBe(first);
  });
});

describe("runTask × 零参数模板请求体拒发", () => {
  let sent: Array<{ url: string; body: Record<string, unknown> }>;

  beforeEach(() => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-runtime-zero-param-"));
    tempRoots.push(root);
    mockedUserDataRoot = root;
    sent = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL, init?: RequestInit) => {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
      sent.push({ url: String(url), body });
      return new Response(JSON.stringify({ id: "job-zero-param" }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    upsertModelCatalogVendor({ key: "zero-param-relay", name: "Zero Param Relay", enabled: true, authType: "bearer", authHeader: "Authorization", baseUrlHint: "https://relay.example" });
    upsertModelCatalogVendorApiKey("zero-param-relay", { apiKey: "test-key" });
    upsertModelCatalogModel({ vendorKey: "zero-param-relay", modelKey: "zero-param-t2i", kind: "image", labelZh: "零参数图像", enabled: true });
    upsertModelCatalogMapping({
      id: "zero-param-relay-t2i",
      vendorKey: "zero-param-relay",
      modelKey: "zero-param-t2i",
      taskKind: "text_to_image",
      name: "Zero param template",
      enabled: true,
      create: {
        method: "POST",
        path: "/images",
        body: { model: "{{model.modelKey}}", prompt: "{{request.prompt}}" },
        response_mapping: { task_id: "id" },
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const dir of tempRoots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("带参考图 + 零参数模板 { model, prompt } → 发送前拒发且 0 HTTP 请求", async () => {
    let thrown: unknown;
    try {
      await runTask({
        vendor: "zero-param-relay",
        request: {
          kind: "text_to_image",
          prompt: "keep the subject",
          extras: {
            modelKey: "zero-param-t2i",
            nodeId: "n1",
            grantId: mintSpendGrant({ nodeIds: ["n1"] }),
            referenceImages: ["https://cdn.example/ref.png"],
          },
        },
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(PreSendError);
    expect((thrown as PreSendError).refusalCode).toBe("reference-unsendable");
    expect((thrown as Error).message).toContain("参考图");
    expect((thrown as Error).message).toContain("没有声明图片参考位，请在调用里写明参数名。");
    expect(sent).toHaveLength(0);
  });

  it("纯文生对照：不带参考 + 零参数模板 { model, prompt } → 正常发出 1 次请求", async () => {
    await runTask({
      vendor: "zero-param-relay",
      request: {
        kind: "text_to_image",
        prompt: "pure text prompt",
        extras: {
          modelKey: "zero-param-t2i",
          nodeId: "n1",
          grantId: mintSpendGrant({ nodeIds: ["n1"] }),
        },
      },
    }).catch(() => undefined);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toEqual({ model: "zero-param-t2i", prompt: "pure text prompt" });
  });
});

describe("手填多参考从登记到发送", () => {
  const script = "await request({ method: 'POST', url: baseUrl + '/manual', body: { images: references.images, videos: references.videos, modeId, taskKind } }); return 'data:video/mp4;base64,eA=='";
  const images = ["second", "first", "third", "fourth"].map((name) => `https://cdn.example.com/${name}.png`);
  const videos = ["clip", "other"].map((name) => `https://cdn.example.com/${name}.mp4`);
  const sent: Array<{ url: string; body: unknown }> = [];
  beforeEach(() => {
    mockedUserDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "manual-media-"));
    tempRoots.push(mockedUserDataRoot);
    sent.length = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(input instanceof Request ? input.url : input), body: JSON.parse(String(init?.body ?? "{}")) });
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const dir of tempRoots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  function register({ template = true, min = 0, max = 3, namedInputs = false, uploads = [] as string[] } = {}) {
    const { vendorKey, modelKey } = createCustomCallDraft({
      vendorName: "Local fixture", modelKey: "manual/motion", kind: "video", baseUrl: "https://relay.example.com",
      authType: "none", apiKey: "",
    });
    finalizeCustomCallDraft({ vendorKey, modelKey, script });
    const draft = createCapabilityContractDraft({ modelKind: "video", defaultModeLabel: "多参考" })!;
    Object.assign(draft.modes[0]!, {
      taskKind: "image_to_video", intent: "character", description: "多参考",
      slots: [
        { ...createCapabilitySlotDraft(), label: "参考图", min: String(min), max: String(max), inputKey: namedInputs ? "cast" : "" },
        { ...createCapabilitySlotDraft(), label: "参考视频", kind: "video_ref", max: "1", inputKey: namedInputs ? "clip" : "" },
      ],
    });
    const { contract, errors } = validateCapabilityContractDraft(draft);
    expect(errors).toEqual({});
    upsertModelCatalogModel({ vendorKey, modelKey, enabled: true, meta: { customCapabilityContract: contract } });
    if (template) upsertModelCatalogMapping({
      vendorKey, modelKey, name: "single", enabled: true, taskKind: "image_to_video", create: NEWAPI_VIDEO_CREATE_OP,
    });
    const row = listModelCatalogModels({ vendorKey })[0]!;
    const meta = replaceCustomCapabilityContractMeta({ modelVendor: vendorKey, modelKey, referenceImageUrls: uploads }, row.meta);
    const target: GenerationCanvasNode = { id: "target", kind: "video", title: "target", prompt: "move", position: { x: 0, y: 0 }, size: { width: 200, height: 120 }, meta };
    function build(n: number, v: number) {
      const sources = [...images.slice(0, n), ...videos.slice(0, v)].map((url, index): GenerationCanvasNode => {
        const type = index < n ? "image" : "video";
        return { ...target, id: "src-" + index, kind: type, meta: {}, result: { id: "r-" + index, type, url, createdAt: 0 } };
      });
      const edges = sources.map(({ id }, order) => ({ id: "edge-" + order, source: id, target: target.id, mode: "reference" as const, order }));
      const references = resolveGenerationReferences(target, { nodes: [...sources, target], edges });
      return buildCatalogTaskRequest(target, { references });
    }
    return { row, build };
  }

  it.each([[1, 0], [2, 0], [1, 1], [3, 1], [0, 1], [0, 0]] as const)("图 %i 张、视频 %i 段全部按连线顺序送达同一次调用", async (n, v) => {
    const { build } = register();
    const { vendor, request } = build(n, v);
    const result = await runTask({ vendor, request: { ...request, extras: { ...request.extras, grantId: mintSpendGrant({ nodeIds: ["target"] }) } } });
    expect(result.status).toBe("succeeded");
    expect(sent).toEqual([{ url: "https://relay.example.com/manual", body: {
      modeId: "default", taskKind: "image_to_video", images: images.slice(0, n), videos: videos.slice(0, v),
    } }]);
  });

  it("自填输入名时，脚本仍按连线在前、上传在后收到同一批图和视频", async () => {
    const { build } = register({ namedInputs: true, uploads: images.slice(2, 3) });
    const { vendor, request } = build(2, 1);
    expect(request.extras?.referenceImageUrls).toEqual(images.slice(0, 3));
    expect(request.extras?.referenceVideoUrls).toEqual(videos.slice(0, 1));
    await runTask({ vendor, request: { ...request, extras: { ...request.extras, grantId: mintSpendGrant({ nodeIds: ["target"] }) } } });
    expect(sent.map((item) => item.body)).toEqual([expect.objectContaining({ images: images.slice(0, 3), videos: videos.slice(0, 1) })]);
  });

  it("设置里的所有模式同步到画布和可用模型清单，旧单图模板不遮住视频槽", () => {
    const { row } = register();
    const listing = deriveModelListing(readCatalog()).find((item) => item.vendor === row.vendorKey);
    expect(listing?.references).toMatchObject({ image: true, multiImage: true, video: true, referenceModes: ["image_to_video"] });
    expect(toCatalogModelOptions([row])[0]?.customCallScriptModes).toEqual(["default"]);
  });

  it("没有模板也能从登记行重开并发送", async () => {
    const { row, build } = register({ template: false });
    expect(row).toMatchObject({ publishedModes: ["image_to_video"], availability: { usable: true } });
    const { vendor, request } = build(1, 1);
    await runTask({ vendor, request: { ...request, extras: { ...request.extras, grantId: mintSpendGrant({ nodeIds: ["target"] }) } } });
    expect(sent.map((item) => item.body)).toEqual([expect.objectContaining({ images: images.slice(0, 1), videos: videos.slice(0, 1) })]);
  });

  it.each([
    ["zh-CN", 4, 0, 3, "张"], ["en", 3, 0, 2, "image"], ["zh-CN", 1, 2, 1, "段"], ["en", 1, 2, 1, "video"],
  ] as const)("超过手填上限先拒发且说清对应数量 %s %i+%i", async (language, n, v, max, label) => {
    const { build } = register({ max: v > 1 ? 3 : max });
    const previous = i18n.language;
    await i18n.changeLanguage(language);
    try {
      const issue = await Promise.resolve().then(() => build(n, v)).catch((error: Error) => error);
      expect(issue).toBeInstanceOf(Error);
      const report = classifyGenerationError((issue as Error).message);
      expect(report.kind).toBe("reference-limit-exceeded");
      expect(report.hint).toContain(String(max));
      expect(report.hint).toContain(String(v > 1 ? v : n));
      expect(report.hint).toContain(label);
      expect(report.hint).not.toMatch(/契约|脚本|JSON|script|contract|\b1 reference videos\b/i);
      expect(sent).toHaveLength(0);
    } finally { await i18n.changeLanguage(previous); }
  });

  it.each([
    ["image", { referenceImages: images.slice(0, 3) }, "2", "3"],
    ["video", { referenceImages: images.slice(0, 1), referenceVideoUrls: videos }, "1", "2"],
  ] as const)("直调无模板也按同一声明拒发超限 %s，发送前就能读出数量", async (context, refs, max, count) => {
    const { row } = register({ template: false, max: 2 });
    await expect(runTask({ vendor: row.vendorKey, request: { kind: "image_to_video", prompt: "move",
      extras: { modelKey: row.modelKey, grantId: "", ...refs },
    } })).rejects.toMatchObject({ refusalCode: "reference-limit-exceeded", refusalParams: { context, max, count } });
    expect(sent).toHaveLength(0);
  });

  it("必需两张时，一张仍须拒发", async () => {
    const { row } = register({ template: false, min: 2 });
    await expect(runTask({ vendor: row.vendorKey, request: { kind: "image_to_video", prompt: "move",
      extras: { modelKey: row.modelKey, grantId: "", referenceImages: images.slice(0, 1) },
    } })).rejects.toMatchObject({ code: "mode_input_missing" });
    expect(sent).toHaveLength(0);
  });
});
