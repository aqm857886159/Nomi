import { createLiveGenerationRuntime } from "./liveGenerationRuntime";
import { createDesktopSubmissionProviders } from "./appIntegration";
import { buildWorld } from "../../tests/world";
import { afterEach, expect, it, vi } from "vitest";
import fs from "node:fs";
import { createCanvasShotRuns } from "./appIntegrationCanvasShot";
import { canvasTestRequest, setupCanvasShots, CANVAS_TEST_PROJECT as projectId } from "./canvasShotTestUtils";
import { createCanvasTransportProvider } from "./canvasTransportProvider";
import { createProductionGenerationSubmission } from "../productionRun/productionGenerationSubmission";
import type { WorkspaceProjectRecordV2 } from "../workspace/workspaceTypes";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

it("uses one dispatch identity and one provider set from approval through paid send", async () => {
  const { root, service, gesture, receipts, senderId } = setupCanvasShots();
  roots.push(root);
  const readProject = vi.fn(() => ({ id: projectId, immutableProjectUuid: "uuid-1", projectGeneration: 1, revision: 3 }) as WorkspaceProjectRecordV2);
  const execute = vi.fn(async () => ({ id: "task-1", kind: "text_to_image", status: "queued" as const, assets: [] }));
  const providers = vi.fn(() => [createCanvasTransportProvider("acme", { execute, fetchResult: async () => { throw Error("no poll"); } })]);
  const runs = createCanvasShotRuns({
    canvasApprovalKey: () => Buffer.from("test-canvas-key"),
    service, receipts, providers, readProject,
    resolveProjectRoot: () => root,
    previewBlock: async () => null,
    quote: () => ({ known: false }),
    observe: () => {},
    notifySettled: async () => {},
    notifyWithdrawn: async () => {},
    buildSubmission: input => createProductionGenerationSubmission({
      ...input, repository: service.repository, intentMacKey: "intent",
      materializeOutput: async () => { throw Error("no output yet"); },
    }),
  });
  await expect(runs.submit({ projectId, nodeId: "node", vendor: "acme", runRecordId: "r", request: canvasTestRequest("node"), senderId, gesture }))
    .resolves.toMatchObject({ id: "task-1" });
  expect(execute).toHaveBeenCalledOnce();
  expect(providers).toHaveBeenCalledOnce();
  expect(readProject).toHaveBeenCalledOnce();
});

it("warms the planning registry on another turn and keeps a changed catalog off the canvas click path", async () => {
  const world = buildWorld({ builtinSeeds: false, projects: [], catalog: { vendors: [{ key: "first", name: "First" }] } });
  const restore = world.activate();
  try {
    const registry = vi.fn(() => ({ resolve: () => { throw new Error("unused"); } }));
    const runtime = createLiveGenerationRuntime({ registry });
    const { warm, canvasProviders, submissionProviders } = createDesktopSubmissionProviders(runtime);
    warm();
    expect(registry).not.toHaveBeenCalled();
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(registry).toHaveBeenCalledOnce();
    expect(submissionProviders().map(p => p.providerId)).toContain("canvas:first");
    expect(canvasProviders()[0]?.providerId).toBe("canvas:first");
    buildWorld({ rootDir: world.rootDir, builtinSeeds: false, projects: [], catalog: { vendors: [{ key: "second", name: "Second" }] } });
    expect(canvasProviders().map(p => p.providerId)).toContain("canvas:second");
    expect(registry).toHaveBeenCalledOnce();
    runtime.current();
    expect(registry).toHaveBeenCalledTimes(2);
  } finally {
    restore();
    world.cleanup();
  }
});
