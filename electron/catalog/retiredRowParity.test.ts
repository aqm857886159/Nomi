// b43624e31 放行了退役行，却把已启用的类型错配也固化为「供应商断开」。
// 两层共读同一份落盘目录：退役或仅登记类型不符应把原节点交给 findExecutableModel；
// 停用与凭据不可用则应在渲染层提示配置，不能提交。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let userDataRoot = "";

vi.mock("electron", () => ({
  app: {
    getPath: () => userDataRoot,
    getAppPath: () => process.cwd(),
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  },
}));

import { listModelCatalogModels, listModelCatalogVendors } from "./catalogStore";
import { findExecutableModel } from "./executableModel";
import { CURRENT_CATALOG_VERSION, type CatalogState, type Model } from "./types";
import { resolveExecutableNodeFromCatalog } from "../../src/workbench/generationCanvas/runner/catalogTaskResolve";
import type { GenerationCanvasNode } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";
import type { ModelCatalogModelDto, ModelCatalogVendorDto } from "../../src/workbench/api/modelCatalogApi";

const now = "2026-09-29T00:00:00.000Z";

/** 老项目里存着 Sora 2 的视频节点（升级前的旧项目长这样）。 */
const oldNode: GenerationCanvasNode = {
  id: "old-sora",
  kind: "video",
  title: "",
  position: { x: 0, y: 0 },
  prompt: "海浪拍打礁石",
  meta: { modelKey: "sora-2", modelAlias: "sora-2", modelVendor: "apimart", vendor: "apimart" },
};

function model(overrides: Partial<Model>): Model {
  return { vendorKey: "apimart", modelKey: "veo3.1-fast", labelZh: "Veo 3.1 Fast", kind: "video", enabled: true, createdAt: now, updatedAt: now, ...overrides };
}

function seed(input: { vendorEnabled?: boolean; missingKey?: boolean; models: Model[] }): void {
  const state: CatalogState = {
    version: CURRENT_CATALOG_VERSION,
    vendors: [{ key: "apimart", name: "APIMart", enabled: input.vendorEnabled ?? true, authType: "bearer", createdAt: now, updatedAt: now }],
    models: input.models,
    mappings: [{
      id: "video", vendorKey: "apimart", modelKey: "sora-2", taskKind: "text_to_video",
      enabled: true, name: "video", create: { method: "POST", path: "/videos" }, createdAt: now, updatedAt: now,
    }],
    apiKeysByVendor: input.missingKey ? {} : {
      apimart: { vendorKey: "apimart", apiKey: Buffer.from("placeholder").toString("base64"), enc: "safeStorage", enabled: true, createdAt: now, updatedAt: now },
    },
  };
  fs.writeFileSync(path.join(userDataRoot, "model-catalog.json"), JSON.stringify(state), "utf8");
}

/** 渲染层：原样放行（交执行侧判）、当场抢答（抛错），还是解析到了可用的行。 */
async function rendererVerdict(code: "model-disabled" | "api-key-missing"): Promise<"defer" | "pre-empt" | "resolved"> {
  try {
    const resolved = await resolveExecutableNodeFromCatalog(oldNode, {
      listCatalogVendors: async () => listModelCatalogVendors() as unknown as ModelCatalogVendorDto[],
      listCatalogModels: async (params) => listModelCatalogModels(params) as unknown as ModelCatalogModelDto[],
    });
    return resolved === oldNode ? "defer" : "resolved";
  } catch (error) {
    // 停用、缺密钥都和主进程那道门同一个码，卡上才说得出是谁怎么了。
    expect(String(error)).toContain(`NOMI_ERR::${code}`);
    return "pre-empt";
  }
}

/** 执行侧：同一个节点身份出门时，唯一的判定说什么。 */
function mainVerdict(): string {
  try {
    findExecutableModel("apimart", "sora-2", "video");
    return "executable";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

beforeEach(() => {
  userDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-retired-row-parity-"));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  fs.rmSync(userDataRoot, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("退役与启用行类型错配由执行侧诊断", () => {
  const image = model({ modelKey: "sora-2", kind: "image" });
  const text = model({ modelKey: "sora-2", kind: "text" });
  const alias = model({ modelKey: "vendor-id", modelAlias: "sora-2", kind: "text" });
  const video = model({ modelKey: "sora-2" });
  const cases = [
    { name: "同类型可用行照常解析", models: [video], renderer: "resolved", main: "executable" },
    { name: "同类型缺凭据，画布先提示配置", missingKey: true, models: [video], renderer: "pre-empt", main: "API key missing: apimart（未配置——请在 Nomi 应用的模型接入里填入 apimart 的 API Key）" },
    { name: "启用供应商的模型已退役", models: [model({})], renderer: "defer", main: "Model is retired: sora-2" },
    { name: "模型停用", models: [{ ...text, enabled: false }], renderer: "pre-empt", main: "Model is not enabled: sora-2" },
    { name: "启用模型登记为图像", models: [image], renderer: "defer", main: "Model kind mismatch: sora-2 (registered=image, requested=video)" },
    { name: "错配且缺请求格式、缺凭据，画布先提示配置", missingKey: true, models: [image], renderer: "pre-empt", main: "Model kind mismatch: sora-2 (registered=image, requested=video)" },
    { name: "启用模型别名命中、登记为文本", models: [alias], renderer: "defer", main: "Model kind mismatch: sora-2 (registered=text, requested=video)" },
    { name: "别名命中停用模型", models: [{ ...alias, enabled: false }], renderer: "pre-empt", main: "Model is not enabled: sora-2" },
    { name: "供应商停用、模型行缺失", vendorEnabled: false, models: [model({})], renderer: "pre-empt", main: "Vendor is not enabled: apimart" },
    { name: "错配且缺凭据，画布先提示配置", missingKey: true, models: [text], renderer: "pre-empt", main: "Model kind mismatch: sora-2 (registered=text, requested=video)" },
  ];

  it.each(cases)("$name", async (testCase) => {
    seed(testCase);
    expect(mainVerdict()).toBe(testCase.main);
    expect(await rendererVerdict(testCase.missingKey ? "api-key-missing" : "model-disabled")).toBe(testCase.renderer);
    expect(oldNode.meta).toMatchObject({ modelKey: "sora-2", modelVendor: "apimart" });
  });
});
