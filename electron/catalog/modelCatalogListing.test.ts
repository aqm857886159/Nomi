import { beforeEach, describe, it, expect, vi } from "vitest";
import { zhAssetLibrary } from "../../src/i18n/locales/assetLibrary";
import type { CatalogState, Mapping, Model, Vendor } from "./types";

// 交付1：deriveModelListing 逐模型 keyStatus（ok/missing/locked）+ 参考承载力真话。
// safeStorage mock 同 secrets.test：哨兵 "FAIL" 明文解密时抛错（模拟身份不匹配 → locked）。
vi.mock("electron", () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plain: string) => Buffer.from(plain, "utf8"),
    decryptString: (buf: Buffer) => {
      const s = buf.toString("utf8");
      if (s === "FAIL") throw new Error("decrypt failed");
      return s;
    },
  },
}));

import { modelSpecRow } from "../shared/agentCapabilities/modelSpecProjection";
import { agentModelEntriesFromCatalog } from "./agentModelEntriesFromCatalog";
import { CUSTOM_CALL_TEMPLATES } from "./customCallContract";
import { deriveModelListing, modelReferenceSelection } from "./modelCatalogListing";
import { apiKeyDecryptStatus } from "./secrets";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
// 主进程诊断输出已收口到 electron/logging/logger（打包后 console.* 没人接住，见
// docs/fixes/2026-09-06-main-process-logs-into-the-void.root-cause.json）。
// 这里改断言那个出口而不是 console：断言从「有人往终端喷了点什么」升级成
// 「哪个模块、什么事件、带哪些字段」，比原来更能说明问题。
const logged = vi.hoisted(() => [] as { level: string; scope: string; event: string; rest: unknown[] }[])
vi.mock("../logging/logger", () => {
  const record = (level: string) => (scope: string, event: string, ...rest: unknown[]) => {
    logged.push({ level, scope, event, rest })
  }
  return {
    logInfo: record("info"),
    logWarn: record("warn"),
    logError: record("error"),
    logDevDetail: () => undefined,
    logVendorCall: () => undefined,
    installMainLogger: () => undefined,
    currentLogFile: () => "",
  }
})

const vendor = (over: Partial<Vendor>): Vendor => ({ key: "v", name: "V", enabled: true, authType: "bearer", createdAt: "t", updatedAt: "t", ...over });
const model = (over: Partial<Model>): Model => ({
  modelKey: "m",
  vendorKey: "v",
  labelZh: "M",
  kind: "image",
  enabled: true,
  customCall: { script: "return { assets: [] }", updatedAt: "t" },
  createdAt: "t",
  updatedAt: "t",
  ...over,
} as Model);
const mapping = (over: Partial<Mapping>): Mapping => ({ id: "id", vendorKey: "v", taskKind: "text_to_image", name: "n", enabled: true, create: { method: "POST", path: "/x", body: {} }, createdAt: "t", updatedAt: "t", ...over } as Mapping);

function state(over: Partial<CatalogState>): CatalogState {
  return { version: 8, vendors: [], models: [], mappings: [], apiKeysByVendor: {}, ...over } as CatalogState;
}

beforeEach(() => {
  logged.length = 0;
});

describe("deriveModelListing — keyStatus 三态（ok / missing / locked）", () => {
  const three = state({
    vendors: [
      vendor({ key: "apimart", name: "APImart" }),
      vendor({ key: "kie", name: "Kie" }),
      vendor({ key: "volcengine", name: "火山" }),
    ],
    models: [
      model({ modelKey: "seedream", vendorKey: "apimart", labelZh: "Seedream" }),
      model({ modelKey: "kie-model", vendorKey: "kie", labelZh: "Kie 模型" }),
      model({ modelKey: "volc-model", vendorKey: "volcengine", labelZh: "火山模型" }),
    ],
    apiKeysByVendor: {
      apimart: { vendorKey: "apimart", apiKey: b64("sk-good"), enc: "safeStorage", enabled: true, createdAt: "t", updatedAt: "t" },
      // kie：完全没有 key 记录 → missing。
      volcengine: { vendorKey: "volcengine", apiKey: b64("FAIL"), enc: "safeStorage", enabled: true, createdAt: "t", updatedAt: "t" },
    },
  });

  it("apimart（key 解得开）→ ok；kie（无记录）→ missing；volcengine（key 在但解不开）→ locked", () => {
    const english = deriveModelListing(three, { locale: "en" });
    expect(english.find(row => row.vendor === "kie")?.statusReason).toContain("Add an API key");
    expect(english.find(row => row.vendor === "volcengine")?.statusReason).toContain("locked");
    const listing = deriveModelListing(three);
    const byVendor = Object.fromEntries(listing.map((e) => [e.vendor, e]));
    expect(byVendor.apimart.keyStatus).toBe("ok");
    expect(byVendor.kie.keyStatus).toBe("missing");
    expect(byVendor.volcengine.keyStatus).toBe("locked");
  });

  it("locked 的一句人话必须指向「在 App 里重新保存」——不再笼统说没配", () => {
    const listing = deriveModelListing(three);
    const volc = listing.find((e) => e.vendor === "volcengine")!;
    expect(volc.statusReason).toContain("重新保存");
    expect(volc.statusReason).toContain("火山");
    expect(volc.statusReason).not.toContain("未配置");
  });

  it("missing 的一句人话指向「去模型接入填 key」，带 vendor 名", () => {
    const listing = deriveModelListing(three);
    const kie = listing.find((e) => e.vendor === "kie")!;
    expect(kie.statusReason).toContain("未配置");
    expect(kie.statusReason).toContain("Kie");
  });

  it("不静默丢没 key 的模型——三个模型全在清单里（kie 也列出，带 missing）", () => {
    const listing = deriveModelListing(three);
    expect(listing.map((e) => e.vendor).sort()).toEqual(["apimart", "kie", "volcengine"]);
  });

  it("authType='none' 的 vendor（如本地 ComfyUI）无需 key → 恒 ok", () => {
    const local = state({
      vendors: [vendor({ key: "comfy", name: "ComfyUI", authType: "none" })],
      models: [model({ modelKey: "flux", vendorKey: "comfy" })],
      apiKeysByVendor: {},
    });
    expect(deriveModelListing(local)[0].keyStatus).toBe("ok");
  });

  it("只列 enabled 模型（停用的不进清单）", () => {
    const withDisabled = state({
      vendors: [vendor({ key: "apimart", name: "APImart" })],
      models: [model({ modelKey: "on", vendorKey: "apimart", enabled: true }), model({ modelKey: "off", vendorKey: "apimart", enabled: false })],
      apiKeysByVendor: { apimart: { vendorKey: "apimart", apiKey: b64("k"), enc: "safeStorage", enabled: true, createdAt: "t", updatedAt: "t" } },
    });
    expect(deriveModelListing(withDisabled).map((e) => e.modelKey)).toEqual(["on"]);
  });

  // 2026-09-11 拍板「自检失败不下架」。旧行为：`meta.adapter` 一存在就只认 activeRevision，
  // 而一次失败的自检恰好只写 state:"failed"、不写 activeRevision —— 按一次验证按钮就把一个
  // 手动配好、本来能在模型框里选到的模型永久抹掉，且没有回头路。自检只增不减。
  it("keeps staged or failed adapter models listed when their raw mappings are enabled", () => {
    const hidden = state({
      vendors: [vendor({ key: "relay", authType: "none" })],
      models: [
        model({ modelKey: "staged", vendorKey: "relay", customCall: undefined, meta: { adapter: { state: "unverified", modes: [], updatedAt: "t" } } }),
        model({ modelKey: "failed", vendorKey: "relay", customCall: undefined, meta: { adapter: { state: "failed", modes: [], updatedAt: "t" } } }),
      ],
      mappings: [
        mapping({ id: "staged-map", vendorKey: "relay", modelKey: "staged", enabled: true }),
        mapping({ id: "failed-map", vendorKey: "relay", modelKey: "failed", enabled: true }),
      ],
    });

    expect(deriveModelListing(hidden).map((entry) => entry.modelKey)).toEqual(["staged", "failed"]);
  });

  it("requires an actual request format even when an old verified revision is recorded", () => {
    const visible = state({
      vendors: [vendor({ key: "relay", authType: "none" })],
      models: [
        model({ modelKey: "legacy-text", vendorKey: "relay", kind: "text", customCall: undefined }),
        model({ modelKey: "legacy-image", vendorKey: "relay", kind: "image", customCall: undefined }),
        model({ modelKey: "legacy-video", vendorKey: "relay", kind: "video", customCall: undefined }),
        model({ modelKey: "legacy-audio", vendorKey: "relay", kind: "audio", customCall: undefined }),
        model({
          modelKey: "active",
          vendorKey: "relay",
          customCall: undefined,
          meta: { adapter: { state: "failed", activeRevision: "revision-good", modes: [{ taskKind: "text_to_image", state: "verified" }], updatedAt: "t" } },
        }),
      ],
    });

    expect(deriveModelListing(visible).map((entry) => entry.modelKey)).toEqual(["legacy-text"]);
  });

  it("lets a raw custom-call script keep an adapter model listed when its self-check has not certified a revision", () => {
    const customCall = state({
      vendors: [vendor({ key: "relay", authType: "none" })],
      models: [
        model({
          modelKey: "scripted",
          vendorKey: "relay",
          customCall: { script: "return { text: 'ok' }", updatedAt: "t" },
          meta: { adapter: { state: "failed", modes: [], updatedAt: "t" } },
        }),
        model({
          modelKey: "failed-without-execution",
          vendorKey: "relay",
          customCall: undefined,
          meta: { adapter: { state: "failed", modes: [], updatedAt: "t" } },
        }),
      ],
    });

    // scripted 有可执行脚本 → 仍然可用；failed-without-execution 没有任何可执行证据 → 仍然不列。
    // 判据回到「这一行到底有没有能跑的东西」，而不是「它进没进过认证域」。
    expect(deriveModelListing(customCall).map((entry) => entry.modelKey)).toEqual(["scripted"]);
  });

  it("reports legacy plaintext credentials as needs_resave with a migration action", () => {
    const legacy = state({
      vendors: [vendor({ key: "relay", name: "Relay" })],
      models: [model({ modelKey: "legacy", vendorKey: "relay" })],
      apiKeysByVendor: {
        relay: { vendorKey: "relay", apiKey: "sk-legacy", enc: "plain", enabled: true, createdAt: "t", updatedAt: "t" },
      },
    });

    expect(deriveModelListing(legacy)[0]).toMatchObject({
      keyStatus: "needs_resave",
      statusReason: expect.stringContaining("重新保存"),
    });
  });
});

describe("deriveModelListing — 解密探测按 vendor 记忆化（单 vendor 多模型只探一次）", () => {
  const singleVendorManyModels = state({
    vendors: [vendor({ key: "apimart", name: "APImart" })],
    models: [
      model({ modelKey: "seedream", vendorKey: "apimart", labelZh: "Seedream" }),
      model({ modelKey: "seedance", vendorKey: "apimart", kind: "video", labelZh: "Seedance" }),
      model({ modelKey: "wan", vendorKey: "apimart", kind: "video", labelZh: "Wan" }),
    ],
    apiKeysByVendor: {
      apimart: { vendorKey: "apimart", apiKey: b64("sk-good"), enc: "safeStorage", enabled: true, createdAt: "t", updatedAt: "t" },
    },
  });

  it("单 vendor 3 个模型 → 解密探测只跑 1 次（记忆化命中，不再逐模型探）", () => {
    const probe = vi.fn(apiKeyDecryptStatus);
    const listing = deriveModelListing(singleVendorManyModels, { keyStatusProbe: probe });
    expect(listing).toHaveLength(3);
    expect(listing.every((e) => e.keyStatus === "ok")).toBe(true); // 命中的都是同一份 ok
    expect(probe).toHaveBeenCalledTimes(1);
    expect(probe).toHaveBeenCalledWith(singleVendorManyModels.apiKeysByVendor.apimart);
  });

  it("locked vendor 多模型：解密只探一次 → 只吐一行解密失败日志（不再 N 行重复）", () => {
    const lockedManyModels = state({
      vendors: [vendor({ key: "volcengine", name: "火山" })],
      models: [
        model({ modelKey: "a", vendorKey: "volcengine" }),
        model({ modelKey: "b", vendorKey: "volcengine" }),
        model({ modelKey: "c", vendorKey: "volcengine" }),
      ],
      apiKeysByVendor: {
        volcengine: { vendorKey: "volcengine", apiKey: b64("FAIL"), enc: "safeStorage", enabled: true, createdAt: "t", updatedAt: "t" },
      },
    });
    // 用真 apiKeyDecryptStatus（会触发 decryptString→抛错→logError）；记忆化后只应有 1 行。
    const listing = deriveModelListing(lockedManyModels);
    expect(listing.every((e) => e.keyStatus === "locked")).toBe(true);
    expect(logged.filter((entry) => entry.event === "api-key-decrypt-failed")).toHaveLength(1);
  });

  it("多 vendor：每个 vendor 各探一次（记忆化不跨 vendor 串台）", () => {
    const probe = vi.fn(apiKeyDecryptStatus);
    const twoVendors = state({
      vendors: [vendor({ key: "apimart", name: "APImart" }), vendor({ key: "kie", name: "Kie" })],
      models: [
        model({ modelKey: "m1", vendorKey: "apimart" }),
        model({ modelKey: "m2", vendorKey: "apimart" }),
        model({ modelKey: "m3", vendorKey: "kie" }),
      ],
      apiKeysByVendor: {
        apimart: { vendorKey: "apimart", apiKey: b64("k"), enc: "safeStorage", enabled: true, createdAt: "t", updatedAt: "t" },
        // kie 无记录 → 记录本身就不算数（credentialRecordCounts），连探针都不调。
      },
    });
    deriveModelListing(twoVendors, { keyStatusProbe: probe });
    // apimart 两个模型只探一次（记忆化）；kie 没有记录，一次都不探（没材料就别开钥匙串）。
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it("authType='none' 的 vendor 恒 ok，压根不调探测（记忆化 + 短路都不触发解密）", () => {
    const probe = vi.fn(apiKeyDecryptStatus);
    const localVendor = state({
      vendors: [vendor({ key: "comfy", name: "ComfyUI", authType: "none" })],
      models: [model({ modelKey: "flux", vendorKey: "comfy" }), model({ modelKey: "sdxl", vendorKey: "comfy" })],
      apiKeysByVendor: {},
    });
    const listing = deriveModelListing(localVendor, { keyStatusProbe: probe });
    expect(listing.every((e) => e.keyStatus === "ok")).toBe(true);
    expect(probe).not.toHaveBeenCalled();
  });
});

describe("deriveModelListing — 参考承载力真话（与 referenceReachability.bodyReferenceSupport 同源）", () => {
  const IMAGE_URLS = "{{request.params.image_urls}}";
  const VIDEO_URLS = "{{request.params.video_urls}}";
  const AUDIO_URLS = "{{request.params.audio_urls}}";

  it("纯文生模型（t2i body 无参考键）→ references 全 false、referenceModes 空", () => {
    const s = state({
      vendors: [vendor({ key: "apimart", name: "APImart" })],
      models: [model({ modelKey: "seedream", vendorKey: "apimart" })],
      mappings: [mapping({ vendorKey: "apimart", modelKey: "seedream", taskKind: "text_to_image", create: { method: "POST", path: "/x", body: { size: "{{request.params.size}}" } } })],
      apiKeysByVendor: { apimart: { vendorKey: "apimart", apiKey: b64("k"), enc: "safeStorage", enabled: true, createdAt: "t", updatedAt: "t" } },
    });
    const entry = deriveModelListing(s)[0];
    expect(entry.references).toMatchObject({ image: false, video: false, audio: false, multiImage: false });
    expect(entry.references.referenceModes).toEqual([]);
  });

  it("i2v body（image_urls 数组 + video_urls + audio_urls）→ 图/视频/音频全能 + 多图 + referenceModes 含 image_to_video", () => {
    const s = state({
      vendors: [vendor({ key: "apimart", name: "APImart" })],
      models: [model({ modelKey: "seedance", vendorKey: "apimart", kind: "video" })],
      mappings: [
        mapping({ id: "t2v", vendorKey: "apimart", modelKey: "seedance", taskKind: "text_to_video", create: { method: "POST", path: "/x", body: { size: "{{request.params.size}}" } } }),
        mapping({ id: "i2v", vendorKey: "apimart", modelKey: "seedance", taskKind: "image_to_video", create: { method: "POST", path: "/x", body: { image_urls: IMAGE_URLS, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS } } }),
      ],
      apiKeysByVendor: { apimart: { vendorKey: "apimart", apiKey: b64("k"), enc: "safeStorage", enabled: true, createdAt: "t", updatedAt: "t" } },
    });
    const entry = deriveModelListing(s)[0];
    expect(entry.references).toMatchObject({ image: true, video: true, audio: true, multiImage: true });
    expect(entry.references.referenceModes).toEqual(["image_to_video"]);
  });

  it("generic（无 modelKey）mapping 也算进模型的参考能力（共享模板）", () => {
    const s = state({
      vendors: [vendor({ key: "relay", name: "Relay" })],
      models: [model({ modelKey: "shared", vendorKey: "relay", kind: "video" })],
      // generic i2v 模板（image 单图聚合位），不绑 modelKey → 该 vendor 下模型共享。
      mappings: [mapping({ id: "g", vendorKey: "relay", taskKind: "image_to_video", create: { method: "POST", path: "/x", body: { image: "{{request.params.image_url}}" } } })],
      apiKeysByVendor: { relay: { vendorKey: "relay", apiKey: b64("k"), enc: "safeStorage", enabled: true, createdAt: "t", updatedAt: "t" } },
    });
    const entry = deriveModelListing(s)[0];
    expect(entry.references.image).toBe(true);
    expect(entry.references.multiImage).toBe(false); // 单图聚合位不是多图
    expect(entry.references.referenceModes).toEqual(["image_to_video"]);
  });

  it("名字像参考的控制键不再点亮目录承载力", () => {
    const s = state({
      vendors: [vendor({ key: "relay", name: "Relay" })],
      models: [model({ modelKey: "controls-only", vendorKey: "relay", kind: "video" })],
      mappings: [mapping({ id: "controls", vendorKey: "relay", modelKey: "controls-only", taskKind: "text_to_video", create: { method: "POST", path: "/x", body: {
        audio: "{{request.params.audio}}",
        generateAudio: "{{request.params.generateAudio}}",
        audio_setting: "{{request.params.audio_setting}}",
        num_images: "{{request.params.num_images}}",
        image_size: "{{request.params.image_size}}",
        voice_id: "{{request.params.voice_id}}",
      } } })],
      apiKeysByVendor: { relay: { vendorKey: "relay", apiKey: b64("k"), enc: "safeStorage", enabled: true, createdAt: "t", updatedAt: "t" } },
    });
    const entry = deriveModelListing(s)[0];
    expect(entry.references).toEqual({ image: false, video: false, audio: false, multiImage: false, referenceModes: [] });
  });

  it("型号名认不出、只靠 meta.archetypeId 认档案的模型：承载力按档案声明（单图），不按键名猜成多图", () => {
    // modelKey 不命中任何档案的型号名，档案只能从 meta 来；档案改图槽声明 imageUrls 最多 1 张，
    // 而键名形态的通用声明是多图。meta 没传到判据就会退回键名推断、说成多图——这条就是要它当场红。
    const s = state({
      vendors: [vendor({ key: "relay", name: "Relay" })],
      models: [model({ modelKey: "relay-custom-edit", vendorKey: "relay", meta: { archetypeId: "rh-seedream-4.5" } })],
      mappings: [mapping({ id: "edit", vendorKey: "relay", modelKey: "relay-custom-edit", taskKind: "image_edit", create: { method: "POST", path: "/x", body: { imageUrls: "{{request.params.imageUrls}}" } } })],
      apiKeysByVendor: { relay: { vendorKey: "relay", apiKey: b64("k"), enc: "safeStorage", enabled: true, createdAt: "t", updatedAt: "t" } },
    });
    const entry = deriveModelListing(s)[0];
    expect(entry.references).toEqual({ image: true, video: false, audio: false, multiImage: false, referenceModes: ["image_edit"] });
  });
});

describe("deriveModelListing — 手填方式的原样模板", () => {
  const template = (id: string) => CUSTOM_CALL_TEMPLATES.find((item) => item.id === id)!.script;
  const images = { kind: "image_ref", min: 0, max: 3, label: "参考图" };
  const videos = { kind: "video_ref", min: 0, max: 1, label: zhAssetLibrary.referenceVideo };
  const first = { kind: "first_frame", min: 1, max: 1, label: "首帧" };
  const none = { image: false, multiImage: false, video: false, audio: false, referenceModes: [] };

  function projected(kind: "image" | "video", slots: { kind: string; min: number; max?: number; label: string }[], script: string, override?: string) {
    const taskKind = kind === "video" ? "image_to_video" : "image_edit";
    const meta = { customCapabilityContract: {
      version: 1, kind, defaultModeId: "manual", transportTaskKind: taskKind,
      modes: [{ id: "manual", intent: kind === "video" ? "character" : "edit", vendorTerm: "多参考",
        hint: "动作", slots, params: [], promptRequired: true }],
    } };
    const customCall = { script, updatedAt: "t",
      ...(override ? { modes: { manual: { script: override, updatedAt: "t" } } } : {}) };
    const catalog = state({
      vendors: [vendor({ authType: "none" })],
      models: [model({ kind, meta, customCall })],
    });
    const rows = deriveModelListing(catalog);
    const agent = agentModelEntriesFromCatalog(catalog);
    expect(rows).toHaveLength(1);
    expect(agent).toHaveLength(1);
    return { references: rows[0]!.references, entry: agent[0]!.entry };
  }

  function references(...args: Parameters<typeof projected>) {
    const { references, entry } = projected(...args);
    const slots = entry.modes.flatMap((mode) => mode.slots);
    expect(slots.some((slot) => slot.kind === "image_ref" || slot.kind === "first_frame")).toBe(references.image);
    expect(slots.some((slot) => slot.kind === "video_ref")).toBe(references.video);
    return references;
  }

  it("只读首帧的模板不能提供参考图或视频，也不列出空的参考方式", () => {
    expect(references("video", [images, videos], template("submitPollVideo"))).toEqual(none);
  });

  it("同一方式保留可发送的首帧，不把另一个可选图片槽算成多图", () => {
    const { references: support, entry } = projected("video", [first, images, videos], template("submitPollVideo"));
    expect(entry.modes).toMatchObject([{ modeId: "manual", consumesAnchors: ["firstFrame"], slots: [{ kind: "first_frame", max: 1 }] }]);
    expect(support).toEqual({
      ...none, image: true, referenceModes: ["image_to_video"],
    });
  });

  it("模板读不到必需的视频时，单送首帧也无法满足该方式", () => {
    const { references: support, entry } = projected("video", [first, { ...videos, min: 1 }], template("submitPollVideo"));
    expect(support).toEqual(none);
    expect(entry).toMatchObject({ modelId: "m", defaultModeId: "", modes: [] });
  });

  it("首尾同方式以及未限定张数的数组在规格和目录中都支持多图", () => {
    const last = { ...first, kind: "last_frame", label: "尾帧" };
    const unlimited = { kind: "image_ref", min: 0, label: "参考图" };
    for (const slots of [[first, last], [unlimited]]) {
      const { references: support, entry } = projected("video", slots, "return { assets: [] }");
      expect(support.multiImage).toBe(true);
      expect(modelSpecRow(entry).accepts.multiImage).toBe(true);
    }
  });

  it("生图模板没有参考输入，方式专用的改图模板按声明保留多图", () => {
    const generate = template("openaiImage");
    expect(references("image", [images], generate)).toEqual(none);
    const edit = template("chatMultimodalEdit");
    expect(references("image", [images], edit, generate)).toEqual(none);
    expect(references("image", [images], generate, edit)).toEqual({
      ...none, image: true, multiImage: true, referenceModes: ["image_edit"],
    });
  });

  it("改写的方式优先于原样通用模板，仍按声明列出多图和视频", () => {
    const script = "return http.post('/manual', { images: references.images, videos: references.videos })";
    expect(references("video", [images, videos], template("submitPollVideo"), script)).toEqual({
      ...none, image: true, multiImage: true, video: true, referenceModes: ["image_to_video"],
    });
  });
});

describe("modelReferenceSelection — 运行时第三闸和清单共用的模型身份", () => {
  const meta = { archetypeId: "rh-seedream-4.5" };

  it("别名和 meta 原样带上；不给 taskKind 就不带这个字段（清单那条路）", () => {
    expect(modelReferenceSelection("relay", { modelKey: "m", modelAlias: "alias", meta })).toEqual({
      vendorKey: "relay",
      modelKey: "m",
      modelAlias: "alias",
      modelMeta: meta,
    });
  });

  it("给了 taskKind 就原样带上，空串也带（运行时那条路，和收成一份之前逐字一致）", () => {
    expect(modelReferenceSelection("relay", { modelKey: "m", meta }, "image_edit")).toMatchObject({ taskKind: "image_edit" });
    const empty = modelReferenceSelection("relay", { modelKey: "m", meta }, "");
    expect(Object.prototype.hasOwnProperty.call(empty, "taskKind")).toBe(true);
    expect(empty.taskKind).toBe("");
  });
});

// 这个模块的**导出面**是一条锁（2026-09-22）。
//
// 为什么要它：`7df4c036f` 在这里只删了两个没人读的 import（合并后压 lint 用的是删真死代码，
// 不是抬上限）。那次改动没有症状、没有直接原因、没有类根因——编一份纠正性根因合同出来，
// 只会让根因台账多一条假记录，所以走的是 `change_kind: "structural"` 那条正规出口。
// 而结构性合同宣称的是「行为逐字不变」，这条断言就是那句话**机器可核**的形状：
// 导出集合少一个、多一个、改个名字，它当场红。
describe("modelCatalogListing 的导出面", () => {
  it("导出集合是一条锁——纯删死 import 不许动它", async () => {
    const module = await import("./modelCatalogListing");
    expect(Object.keys(module).sort()).toEqual([
      "deriveModelListing",
      "mappingsForModel",
      "modelModeBodies",
      "modelReferenceSelection",
    ]);
    // 2026-10-05：referenceModeForIntent / videoBodyKeysForModel 只服务于已删的 core.generateOnProject，随它一起删（P1）。
    // 2026-10-25：加 modelReferenceSelection——运行时第三闸和清单承载力共用一份模型身份，原来清单里手拼一份、runtime.ts 又手拼一份。
  });
});
