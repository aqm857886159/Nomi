// 类级回归：节点上的模型身份**写得进就必须校验、写进去就必须读得回来**。
//
// 旧状态是两个缺口互相掩护：走外部助手这条路时没有任何一处核过模型名，同时 `canvasRead` 的节点
// **一个模型字段都不返回**，于是写错的模型键既拦不住、也读不回来——外部宿主要到点生成那一刻才发现。
// 这里走的就是那扇真门（`dispatchCanvasWrite` + 真准入 + 真目录），不是替它写的桩。
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("electron", async () => {
  const nodeFs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { electronStub } = await import("../parity/parityElectronMock");
  return electronStub(nodeFs.mkdtempSync(path.join(os.tmpdir(), "nomi-node-model-identity-")));
});

import { buildWorld } from "../../tests/world";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { projectCanvasRead } from "../shared/agentCapabilities/canvasRead";
import type { CanvasSnapshot } from "./canvasGraph";
import { createCanvasNodeAdmission } from "./canvasNodeAdmission";
import { dispatchCanvasWrite } from "./dispatcherCanvas";
import { createLiveGenerationRuntime } from "./liveGenerationRuntime";

// 内置目录 + APIMart 一把加密好的假钥匙，经造世界的主人落盘。只建卡、不发请求。
const now = new Date().toISOString();
const world = buildWorld({ projects: [], encryptedApiKeys: { apimart: makeApiKeyRecordFromPlain("test-key", "apimart", true, now, now) } });
const restoreWorld = world.activate();
const admitCanvasNodes = createCanvasNodeAdmission(createLiveGenerationRuntime());
afterAll(() => { restoreWorld(); world.cleanup(); });

const create = async (node: Record<string, unknown>, admit = admitCanvasNodes) => {
  let canvas: CanvasSnapshot = { nodes: [], edges: [] };
  const gateway = { readDoc: async () => canvas, apply: async (next: CanvasSnapshot) => { canvas = next; } };
  const receipt = dispatchCanvasWrite({
    operation: "create_canvas_nodes", summary: "one", nodes: [{ clientId: "n", title: "n", prompt: "p", ...node }],
  }, { makeGateway: () => gateway, admitCanvasNodes: admit } as never, { projectId: "p" } as never);
  return { receipt, canvas: () => canvas };
};

describe("canvas node model identity", () => {
  it.each([
    ["a model name the catalog does not have", { kind: "image", model: "no-such-model@apimart" }],
    ["a model whose kind does not match the node", { kind: "image", model: "doubao-seedance-2.0@apimart" }],
  ])("refuses %s and leaves the canvas alone", async (_what, node) => {
    const { receipt, canvas } = await create(node);
    await expect(receipt).rejects.toMatchObject({ code: "unknown_model_identity" });
    expect(canvas().nodes).toEqual([]);
  });

  it.each([{}, { params: { aspectRatio: "1:1" } }])("lands the host's suggested model on a new unnamed image node (%j)", async extra => {
    const resolver = createLiveGenerationRuntime().openCall().defaultModelForTaskKind;
    const expected = resolver.recommendationForTaskKind?.("text_to_image");
    expect(expected).toBeDefined();
    const { receipt, canvas } = await create({ kind: "image", ...extra });
    const result = await receipt;
    // 没人点名的型号落到节点上带着记号：直接生成档凭它退回确认卡。
    expect(canvas().nodes[0]!.meta).toMatchObject({ modelKey: expected?.modelId, modelVendor: expected?.providerId, modelAuto: true });
    expect(JSON.stringify(result)).toContain(expected?.modelId);
  });

  it.each(["image", "text", "output"])("can create an empty %s node when the catalog offers no model", async kind => {
    const empty = createCanvasNodeAdmission(createLiveGenerationRuntime({ catalogReader: () => ({ version: 1, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }) }));
    const { receipt, canvas } = await create({ kind }, empty);
    await receipt;
    expect(canvas().nodes[0]!.meta).not.toHaveProperty("modelKey");
  });

  it("reads the model identity back out of the canvas", async () => {
    const { receipt, canvas } = await create({ kind: "video", model: "doubao-seedance-2.0@apimart", variantId: "mini", modeId: "t2v" });
    await receipt;
    const [node] = projectCanvasRead(canvas()).nodes;
    expect(node).toMatchObject({ model: "doubao-seedance-2.0@apimart", variantId: "mini", modeId: "t2v" });
    expect(node).not.toHaveProperty("modelKey");
    expect(node).not.toHaveProperty("vendor");
  });

  it("omits model, variant and mode for a node that carries no model", () => {
    const read = projectCanvasRead({ nodes: [{ id: "n1", kind: "text", meta: {} }], edges: [] });
    expect(read.nodes[0]).not.toHaveProperty("model");
    expect(read.nodes[0]).not.toHaveProperty("variantId");
    expect(read.nodes[0]).not.toHaveProperty("modeId");
  });
});
