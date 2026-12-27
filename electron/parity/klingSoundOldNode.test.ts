/**
 * 可灵 3.0 的声音开关存在节点上一直叫 `sound`。各家发送的字段不同名（KIE `audio`、fal `generate_audio`），名字在发送时换，
 * 存盘名不动：老项目里开着的声音升级后照样发出去，关着的也真的发「关」（fal 不带这个字段会默认开声、多收一半钱）。
 * 走画布点生成那条真路（组请求 → 发送），出站接在本机，不连供应商。
 */
import { afterAll, expect, it, vi } from "vitest";

const rootDir = await vi.hoisted(async () => (await import("../../scripts/_test-temp.mjs")).makeTempDir("nomi-kling-sound-"));
vi.mock("electron", async () => (await import("./parityElectronMock")).electronStub(rootDir));
vi.mock("../capabilityCore/rendererBridge", () => ({ requestRendererDecision: async () => ({ confirmed: true }), requestRenderer: async () => ({}) }));

import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { buildWorld } from "../../tests/world";
import { createGenerationNode } from "../../src/workbench/generationCanvas/model/graphOps";
import { buildCatalogTaskRequest } from "../../src/workbench/generationCanvas/runner/catalogTaskActions";
import { resolveGenerationReferences } from "../../src/workbench/generationCanvas/runner/generationReferenceResolver";
import { driveEngineA, installFetchCapture } from "./generationParityTestUtils";

const capture = installFetchCapture();
const now = "2026-12-27T00:00:00.000Z";
const world = buildWorld({
  rootDir, projects: [],
  encryptedApiKeys: Object.fromEntries(["kie", "fal"].map((key) => [key, { ...makeApiKeyRecordFromPlain(`sk-parity-${key}`, key, true, now, now) }])),
});
const restoreWorld = world.activate();
afterAll(() => { capture.restore(); restoreWorld(); world.cleanup(); });

/** 0.25 存下来的可灵 3.0 节点：两家当时都用共用那份参数（画质、时长、比例、声效）。 */
const savedNode = (vendor: string, modelKey: string, modeId: string, sound: boolean) => ({
  ...createGenerationNode({ id: "n", kind: "video", prompt: "雨夜" }),
  meta: {
    modelKey, modelVendor: vendor, archetype: { id: "kling-3.0", modeId }, mode: "pro", duration: "5", aspect_ratio: "16:9", sound,
    ...(modeId === "i2v" ? { image_urls: ["https://assets.example.com/first.png"] } : {}),
  },
});

const VENDORS = [
  { vendor: "kie", modelKey: "kling-3.0", sent: (body: unknown) => (body as { input: { audio: unknown } }).input.audio },
  { vendor: "fal", modelKey: "fal-ai/kling-video/v3/pro", sent: (body: unknown) => (body as { generate_audio: unknown }).generate_audio },
];

it.each(VENDORS.flatMap((row) => ["t2v", "i2v"].flatMap((modeId) => [true, false].map((sound) => ({ ...row, modeId, sound })))))(
  "老节点的声音开关照样发出去：$vendor $modeId sound=$sound",
  async ({ vendor, modelKey, modeId, sound, sent }) => {
    const node = savedNode(vendor, modelKey, modeId, sound);
    const { request } = buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, { nodes: [node], edges: [] }), idempotencyKey: "kling-sound" });
    const record = await driveEngineA(capture, { vendorKey: vendor, kind: request.kind, prompt: request.prompt, extras: { ...(request.extras as Record<string, unknown>), projectId: "p" } });
    expect("failure" in record ? record.failure : sent(capture.calls[0]!.body)).toBe(sound);
  },
);
