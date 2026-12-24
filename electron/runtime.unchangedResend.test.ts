/**
 * 「什么都不改，从画布原样再发一次」会不会真发出去。原因表里答 stops-here 的每一类都在这里量：渲染层真拼请求 →
 * 真 runTask（节点付费提交里交给它的那一步）→ 和画布提交同一套错误包裹 → 数供应商收到几笔。没改时发两次都是 0 笔；改好以后同一个节点发得出 1 笔。新原因填了 stops-here
 * 却没有对应的一行，本文件当场红。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let userData = "";

vi.mock("electron", () => ({
  app: { getPath: () => userData, getAppPath: () => process.cwd() },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString(),
  },
}));
vi.mock("./capabilityCore/rendererBridge", () => ({
  requestRendererDecision: vi.fn(async () => ({ confirmed: true })),
  requestRenderer: vi.fn(async (operation: string) => { throw new Error(`unexpected renderer operation: ${operation}`); }),
}));

import { buildWorld, type World } from "../tests/world";
import { makeApiKeyRecordFromPlain } from "./catalog/secrets";
import { runTask } from "./runtime";
import { mintSpendGrant } from "./spendGrant";
import { SubmissionNotDispatchedError } from "./productionRun/submissionOutbox";
import { runTaskIpcGuard } from "./tasks/taskIpcGuard";
import { GENERATION } from "./shared/observability/errorTaxonomyDomains";
import { classifyGenerationError } from "../src/workbench/observability/classifyError";
import { buildCatalogTaskRequest } from "../src/workbench/generationCanvas/runner/catalogTaskActions";
import type { GenerationCanvasNode } from "../src/workbench/generationCanvas/model/generationCanvasTypes";

type Setup = { apiKey?: string | null; baseUrlHint?: string; model?: Record<string, unknown>; mappings?: Array<["text_to_image" | "image_edit", Record<string, unknown>]> };

const textBody = { model: "{{model.modelKey}}", prompt: "{{request.prompt}}" };
const READY: Setup = { mappings: [["text_to_image", textBody]] };
const SENDS = "await request({ method: 'POST', url: baseUrl + '/images', body: { prompt } }); return 'data:image/png;base64,eA=='";
/** 请求体里引用了参数、却没有放参考的位置：参考发不出的那种通道（完全不引用参数的请求体守卫认不出来）。 */
const sizedBody = { ...textBody, size: "{{request.params.size}}" };

/** 按主人函数造一个中转连接的世界：默认有密钥、有地址、模型启用；每一格只写自己和默认哪里不同。 */
function relayWorld({ apiKey = "sk-relay", baseUrlHint = "https://relay.example.com/v1", model = {}, mappings = [] }: Setup): World {
  const at = new Date().toISOString();
  return buildWorld({
    projects: [], builtinSeeds: false,
    ...(apiKey ? { encryptedApiKeys: { relay: makeApiKeyRecordFromPlain(apiKey, "relay", true, at, at) } } : {}),
    catalog: {
      vendors: [{ key: "relay", name: "中转站", baseUrlHint, authType: "bearer", enabled: true }],
      models: [{ vendorKey: "relay", modelKey: "paint", kind: "image", enabled: true, ...model }],
      mappings: mappings.map(([taskKind, body]) => ({
        vendorKey: "relay", taskKind, name: taskKind,
        create: { method: "POST", path: "/images/generations", headers: { Authorization: "Bearer {{user_api_key}}" }, body },
      })),
    },
  });
}

type Case = { broken: Setup; fixed: Setup; references?: string[] };

const CASES: Record<string, Case> = {
  "api-key-missing": { broken: { ...READY, apiKey: null }, fixed: READY },
  "model-not-published": { broken: {}, fixed: READY },
  "model-disabled": { broken: { ...READY, model: { enabled: false } }, fixed: READY },
  "request-header-invalid": { broken: { ...READY, apiKey: "sk-密钥里混进了中文" }, fixed: READY },
  "connector-invalid": { broken: { ...READY, baseUrlHint: "" }, fixed: READY },
  "custom-script-failed": { broken: { model: { customCall: { script: "throw new Error('boom')" } } }, fixed: { model: { customCall: { script: SENDS } } } },
  // 参考发不出：改图通道的请求体里没有放参考的位置；修法是换成带得上的通道。
  "reference-unsendable": {
    references: ["https://cdn.example.com/dog.png"],
    broken: { mappings: [["image_edit", sizedBody]] },
    fixed: { mappings: [["image_edit", { ...sizedBody, image: "{{request.params.referenceImages}}" }]] },
  },
};

async function sendFromCanvas(references?: string[]) {
  const node = { id: "n1", kind: "image", title: "n1", prompt: "远景，雨后天台", position: { x: 0, y: 0 }, meta: { modelVendor: "relay", modelKey: "paint" } } as GenerationCanvasNode;
  const built = buildCatalogTaskRequest(node, references ? { references: { referenceImages: references } } : {});
  try {
    await runTaskIpcGuard({}, () => runTask({ vendor: built.vendor, request: { ...built.request, extras: { ...built.request.extras, grantId: mintSpendGrant({ nodeIds: ["n1"] }) } } })
      .catch((error: unknown) => { throw new SubmissionNotDispatchedError(error as Error, "never_reached_network"); }));
    return "sent";
  } catch (error) {
    return classifyGenerationError((error as Error).message).kind;
  }
}

const opened: Array<() => void> = [];
function open(setup: Setup): void {
  const world = relayWorld(setup);
  const restore = world.activate();
  opened.push(() => { restore(); world.cleanup(); });
}

beforeEach(() => { userData = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-unchanged-resend-")); });
afterEach(() => {
  vi.unstubAllGlobals();
  for (const close of opened.splice(0).reverse()) close();
  fs.rmSync(userData, { recursive: true, force: true });
});

describe("原样再发停在本机的原因：从画布发两次，供应商一笔都收不到", () => {
  it("表里答 stops-here 的每一类都量过", () => {
    const declared = Object.entries(GENERATION).filter(([, row]) => row.actions.unchangedResend === "stops-here").map(([kind]) => kind);
    expect(declared.sort()).toEqual(Object.keys(CASES).sort());
  });

  it.each(Object.entries(CASES))("%s", async (kind, scenario) => {
    const vendorReceived = vi.fn(async () => new Response(JSON.stringify({ data: [{ url: "https://cdn.example.com/out.png" }] }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", vendorReceived);
    open(scenario.broken);
    expect(await sendFromCanvas(scenario.references)).toBe(kind);
    expect(await sendFromCanvas(scenario.references)).toBe(kind);
    expect(vendorReceived).not.toHaveBeenCalled();
    open(scenario.fixed);
    await sendFromCanvas(scenario.references);
    const posts = vendorReceived.mock.calls.filter((call) => (call as unknown as [unknown, RequestInit?])[1]?.method === "POST");
    expect(posts, "改好以后发得出").toHaveLength(1);
  });
});

describe("参考超上限：画布会改少了再发，所以表里答 trimmed-request", () => {
  it("接了 20 张，画布拼出来的请求只带上限那几张", () => {
    const references = Array.from({ length: 20 }, (_, index) => `https://cdn.example.com/${index}.png`);
    const node = { id: "n2", kind: "image", title: "n2", prompt: "p", position: { x: 0, y: 0 }, meta: { modelVendor: "relay", modelKey: "gpt-image-2", archetype: { id: "gpt-image-2", modeId: "i2i" } } } as GenerationCanvasNode;
    const sent = (buildCatalogTaskRequest(node, { references: { referenceImages: references } }).request.extras?.archetypeInput as Record<string, unknown>).input_urls as string[];
    expect(sent.length).toBeLessThan(references.length);
    expect(GENERATION["reference-limit-exceeded"].actions.unchangedResend).toBe("trimmed-request");
  });
});

describe("缺参考图：没改时一笔不发，补上图点重试发出 1 笔", () => {
  it("image_edit", async () => {
    const vendorReceived = vi.fn(async () => new Response(JSON.stringify({ data: [{ url: "https://cdn.example.com/out.png" }] }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", vendorReceived);
    open({ mappings: [["image_edit", { ...textBody, image: "{{request.params.referenceImages}}" }]] });
    const send = (extras: Record<string, unknown>) => runTaskIpcGuard({}, () => runTask({ vendor: "relay", request: { kind: "image_edit", prompt: "雨后天台", extras: { modelKey: "paint", grantId: mintSpendGrant({ nodeIds: ["n1"] }), nodeId: "n1", ...extras } } })
      .catch((error: unknown) => { throw new SubmissionNotDispatchedError(error as Error, "never_reached_network"); }))
      .then(() => "sent", (error: Error) => classifyGenerationError(error.message).kind);
    expect(await send({})).toBe("input");
    expect(vendorReceived).not.toHaveBeenCalled();
    await send({ referenceImages: ["https://cdn.example.com/dog.png"] });
    expect(vendorReceived.mock.calls.filter((call) => (call as unknown as [unknown, RequestInit?])[1]?.method === "POST")).toHaveLength(1);
  });
});

it("脚本抛出和缺图守卫一字不差的那句：真跑脚本，卡上是脚本出错", async () => {
  vi.stubGlobal("fetch", vi.fn());
  open({ model: { customCall: { script: "throw new Error('图生图缺少参考图：这次请求里没有任何图片可以发给模型。')" } } });
  expect(await sendFromCanvas()).toBe("custom-script-failed");
});
