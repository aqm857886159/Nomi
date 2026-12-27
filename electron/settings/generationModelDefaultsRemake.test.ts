// 照一条片子拍新的，用哪个型号听他的：设置里的默认视频模型是秘塔的 H3，起草不点名就是 H3，报价也是 H3 那一份（秘塔按积分报）。
// 走真目录、真价目表、助手起草的真入口。
import { expect, it, onTestFinished, vi } from "vitest";
import { buildWorld } from "../../tests/world";
import { verbToTransportCall } from "../agentLane/laneVerbTransport";
import { quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
import { readCatalog } from "../catalog/catalogStore";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { writeGenerationModelDefaults } from "./generationModelDefaultsSettings";
import type { GenerationProviderBootstrap } from "../capabilityCore/generationProviderBootstrap";
import { createPiGenerationTransportAdapterForTest } from "../capabilityCore/generationPlanning.testkit";
import { createLiveGenerationRuntime } from "../capabilityCore/liveGenerationRuntime";
import { createGenerationPlanningHandler } from "../capabilityCore/mcpGenerationTools";
import { createInMemoryGenerationOperationStore } from "../capabilityCore/mcpGenerationOperationMemoryStore";
import { lease } from "../capabilityCore/agentPanelSpendConfirmTestUtils";

vi.mock("electron", async () => (await import("../parity/parityElectronMock")).electronStub("/nonexistent"));

it("默认是秘塔 H3：起草的两镜都是 H3，480p 那一档按它的积分价报", async () => {
  const at = "2026-12-27T00:00:00.000Z";
  const world = buildWorld({ projects: [], encryptedApiKeys: Object.fromEntries(["metaso", "apimart"].map((vendor) => [vendor, makeApiKeyRecordFromPlain("synthetic", vendor, true, at, at)])) });
  const leave = world.activate();
  onTestFinished(() => { leave(); world.cleanup(); });
  writeGenerationModelDefaults({ schemaVersion: 2, byKind: { video: { vendorKey: "metaso", modelKey: "MiniMax-H3" } } });
  const capabilities = { submitIdempotency: false, query: true, reconcile: true, cancel: false };
  const ready = { providerReady: true, capabilities };
  const operations = createInMemoryGenerationOperationStore();
  const handler = createGenerationPlanningHandler({
    operations, now: () => at,
    catalog: createLiveGenerationRuntime({ catalogReader: readCatalog, bootstrap: () => ({ providers: [], readinessByProvider: { metaso: ready, apimart: ready } }) as GenerationProviderBootstrap }),
    resolveAssetReferenceIdentity: (_project: string, assetId: string) => ({ contentHash: assetId.padEnd(64, "0"), version: 1, kind: "image" }),
  } as never);
  const adapter = createPiGenerationTransportAdapterForTest(lease as never, { planning: handler as never, leaseFor: () => lease });
  const args = { media: "video", aspectRatio: "9:16", filmTableId: "table-1", options: [{ name: "resolution", value: "480p" }], shots: [
    { prompt: "手挤出一条膏体，泡沫由蓝变白", durationSec: 2.5, filmRowIds: ["fact-1"], references: ["tube"] },
    { prompt: "老叮站上洗手台", durationSec: 4, filmRowIds: ["fact-2"], references: ["tube"] },
  ] };
  const reply = await adapter.tryExecute(verbToTransportCall({ toolCallId: "call", toolName: "add_shots", args }, [])!.call, new AbortController().signal);
  if (!reply?.ok) throw new Error(reply?.message);
  const operationId = /"operationId":"([^"]+)"/.exec(JSON.stringify(reply.result))![1]!;
  const { shots } = (await operations.read(lease.projectId, operationId))!;
  expect(shots!.map(({ candidate }) => [candidate.providerId, candidate.modelId])).toEqual([["metaso", "MiniMax-H3"], ["metaso", "MiniMax-H3"]]);

  const { candidate } = shots![1]!;
  const price = quoteFinalRequest({ vendorKey: candidate.providerId, request: { kind: "image_to_video", prompt: candidate.prompt, extras: {
    ...candidate.parameters, modelKey: candidate.modelId, modeId: "ref", archetypeInput: { reference_image_urls: ["https://example.invalid/tube.png"] },
  } } }, readCatalog());
  expect(price).toMatchObject({ kind: "estimate", unit: "credits" });
  expect((price as { credits: number }).credits).toBeCloseTo(4 * 6.82, 2);
});
