import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";

// Electron 桩在导入产品模块前就要有目录。把这一份根交给测试世界统一回收。
const rootDir = await vi.hoisted(async () => {
  const { makeTempDir } = await import("../../scripts/_test-temp.mjs");
  return makeTempDir("nomi-run-frames-");
});
vi.mock("electron", async () => {
  const { electronStub } = await import("../parity/parityElectronMock");
  return electronStub(rootDir);
});
vi.mock("../catalog/dreaminaCli", async () => (await import("./parityElectronMock")).dreaminaCliStub());
vi.mock("../capabilityCore/rendererBridge", () => ({
  requestRendererDecision: async () => ({ confirmed: true }),
  requestRenderer: async (operation: string) => {
    throw new Error(`no renderer bridge in run-frame matrix: ${operation}`);
  },
}));

import { EVERY_VARIANT, resolveModelArchetype } from "../shared/modelArchetypes";
import { modeTransportFor } from "../shared/videoCapabilities/modeTransport";
import { spendReferenceKey } from "../shared/contracts/pendingSpendConfirm";
import { createGenerationNode } from "../../src/workbench/generationCanvas/model/graphOps";
import { buildCatalogTaskRequest } from "../../src/workbench/generationCanvas/runner/catalogTaskActions";
import { resolveGenerationReferences } from "../../src/workbench/generationCanvas/runner/generationReferenceResolver";
import { driveEngineA, driveEngineB, installFetchCapture } from "../parity/generationParityTestUtils";
import { recordFields, type OutboundRecord } from "../parity/outboundRecord";
import { buildWorld } from "../../tests/world";
import { BUILTIN_VENDOR_SEEDS } from "../catalog/builtinVendorSeeds";
import { dreaminaStatus } from "../catalog/dreaminaLoginIpc";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { readCatalog } from "../catalog/catalogStore";

const capture = installFetchCapture();
const now = "2026-12-25T00:00:00.000Z";
const world = buildWorld({
  rootDir,
  projects: [],
  catalog: { vendors: ["dreamina", "volcengine_speech"].map((key) => ({ key, enabled: true })) },
  encryptedApiKeys: Object.fromEntries(BUILTIN_VENDOR_SEEDS.map(({ key }) =>
    [key, { ...makeApiKeyRecordFromPlain(`sk-parity-${key}`, key, true, now, now) }])),
});
const restoreEnvironment = world.activate();
const seeded = readCatalog();
const dreaminaLogin = await dreaminaStatus();
afterAll(() => {
  restoreEnvironment();
  world.cleanup();
});
afterAll(capture.restore);


/**
 * 首尾帧在两条发送路上是同一份答案：画布（引擎 A）发到请求体哪几个字段，Run 路（外部助手、不经付费卡的派发）就发到哪几个。
 * 以前 Run 路按一张固定键名表判断「请求体收不收首帧」，方式声明用自己键名的接入方（火山、RunningHub、MiniMax、Runway …）
 * 明说的首帧一律被拒。
 */
const U = "https://assets.example.com/ref/frame-";
const FRAMES = ["first_frame", "last_frame"] as const;
type Frame = (typeof FRAMES)[number];
/** 主线上本来就和画布不一样的两行，原因都不在首尾帧落位上。 */
const KNOWN_DIFFERENT = new Set([
  "apimart kling-v4 extend", // 这个方式要源视频，只给尾帧时两条路判法不同
  "apimart muse-video-ext auto", // auto 在画布上归到参考图数组
]);

const sentFrames = (record: OutboundRecord): string | null => record.request
  ? [...recordFields(record)].filter(([path, value]) => path.startsWith("body.") && String(value).includes(U))
    .map(([path, value]) => `${path}=${String(value).includes(`${U}first_frame`) ? "first" : "last"}`).sort().join(",")
  : null;

const frameModes = seeded.models.filter((model) => model.kind === "video").flatMap((row) => {
  const archetype = resolveModelArchetype({ modelKey: row.modelKey, modelAlias: row.modelAlias, vendorKey: row.vendorKey, meta: row.meta }, { variant: EVERY_VARIANT });
  return (archetype?.modes ?? []).filter((mode) => mode.slots.some((slot) => FRAMES.includes(slot.kind as Frame)))
    .map((mode) => ({ name: `${row.vendorKey} ${row.modelKey} ${mode.id}`, row, archetype: archetype!, mode,
      slots: FRAMES.filter((frame) => mode.slots.some((slot) => slot.kind === frame)) }));
});
type FrameMode = (typeof frameModes)[number];

function runPath({ row, archetype, mode }: FrameMode, frames: readonly Frame[]): Promise<OutboundRecord> {
  const references = frames.map((role) => ({ assetId: U + role, contentHash: role, version: 1, kind: "image" as const, role }));
  return driveEngineB(capture, {
    vendorKey: row.vendorKey, modelId: row.modelKey, mode: modeTransportFor(mode, archetype, row.vendorKey) ?? "", modeId: mode.id,
    prompt: "p", parameters: {}, references: references as never,
    referenceUrls: Object.fromEntries(references.map((reference) => [spendReferenceKey(reference as never), U + reference.role])),
  });
}

async function canvasPath({ row, archetype, mode }: FrameMode, frames: readonly Frame[]): Promise<string | null> {
  const meta: Record<string, unknown> = { modelKey: row.modelKey, modelVendor: row.vendorKey, vendor: row.vendorKey, archetype: { id: archetype.id, modeId: mode.id } };
  for (const frame of frames) meta[frame === "first_frame" ? "firstFrameUrl" : "lastFrameUrl"] = U + frame;
  const node = { ...createGenerationNode({ id: "n", kind: archetype.kind, prompt: "p" }), meta } as never;
  try {
    const { request } = buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, { nodes: [node], edges: [] }) });
    return sentFrames(await driveEngineA(capture, { vendorKey: row.vendorKey, kind: request.kind, prompt: request.prompt,
      extras: { ...(request.extras as Record<string, unknown>), projectId: "parity-project", idempotencyKey: randomUUID() } }));
  } catch {
    return null;
  }
}

describe("Run 路的首尾帧与画布同一份答案", () => {
  it("全部带帧格的方式：画布发到哪几个字段，Run 路就发到哪几个；画布发不出的也不发", async () => {
    expect(dreaminaLogin).toMatchObject({ installed: true, loggedIn: true });
    expect(frameModes.some(({ row }) => row.vendorKey === "dreamina")).toBe(true);
    const different: string[] = [];
    let sent = 0;
    for (const item of frameModes.filter(({ name }) => !KNOWN_DIFFERENT.has(name))) {
      // 帧格全给；尾帧可留空的方式再比一次只给首帧。
      const lastOptional = item.mode.slots.some((slot) => slot.kind === "last_frame" && !slot.min);
      for (const frames of [item.slots, ...(lastOptional && item.slots.length > 1 ? [item.slots.slice(0, 1)] : [])]) {
        const canvas = await canvasPath(item, frames);
        const run = sentFrames(await runPath(item, frames));
        if (canvas !== run) different.push(`${item.name} [${frames.join("+")}] canvas=${canvas} run=${run}`);
        else if (run) sent += 1;
      }
    }
    expect(different).toEqual([]);
    expect(sent).toBeGreaterThan(100);
  }, 120_000);

  it("只给尾帧：不许顶进首帧位置发出去", async () => {
    const wrong: string[] = [];
    for (const item of frameModes.filter((candidate) => candidate.slots.includes("last_frame") && !KNOWN_DIFFERENT.has(candidate.name))) {
      const run = sentFrames(await runPath(item, ["last_frame"]));
      // 发出去就只许带一次：同一张尾帧同时出现在两个字段 = 其中一个是首帧位。
      if (run && run.split(",").length > 1) wrong.push(`${item.name} ${run}`);
      // 尾帧只有单图位可走的接入方：扣钱之前就拒。
      if (item.name === "runway hailuo3 i2v") expect(run).toBeNull();
    }
    expect(wrong).toEqual([]);
  }, 120_000);

  it("方式要首帧而没给：扣钱之前拒，话里说缺首帧", async () => {
    for (const name of ["minimax MiniMax-H3 i2v", "volcengine doubao-seedance-2-0-260128 first", "runway seedance2 first", "runninghub kling-v3.0-pro image"]) {
      const item = frameModes.find((candidate) => candidate.name === name)!;
      const record = await runPath(item, []);
      expect(record.request, name).toBeUndefined();
      expect(record.failure?.message, name).toContain("这个方式需要首帧");
    }
  }, 60_000);
});
