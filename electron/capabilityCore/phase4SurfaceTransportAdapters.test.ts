import { afterEach, describe, expect, it, vi } from "vitest";

import { applyMediaToolCall, type MediaToolRuntime } from "../../src/workbench/timeline/agent/mediaToolCall";
import { createProjectSessionTestHarness } from "../../src/workbench/project/projectSessionTestHarness";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import { createExtendedLaneTools } from "../agentLane/laneExtendedTools";
import { settleSurfacePortHandler, unwrapSurfacePortIpcResponse } from "../shared/surfacePortBinding";
import { createCanvasReadSurfaceRegistry, createSurfaceOwnerAuthority } from "./canvasReadSurfaceRegistry";
import { createPiPhase4SurfaceTransportAdapter } from "./phase4SurfaceTransportAdapters";
import { openAndCommit } from "./canvasReadSurfaceTestSupport";

async function setup() {
  const ownerAuthority = createSurfaceOwnerAuthority();
  const owner = ownerAuthority.capture({
    contents: {},
    frame: {},
    webContentsId: 1,
    processId: 2,
    frameRoutingId: 3,
    origin: "file://",
    isLive: () => true,
  });
  let sequence = 0;
  const registry = createCanvasReadSurfaceRegistry({
    ownerAuthority,
    resolveProjectIdentity: async () => ({
      projectId: "project-a",
      immutableProjectUuid: "00000000-0000-4000-8000-000000000001",
      projectGeneration: 1,
      canonicalRootPath: "/private/project-a",
      canonicalRootDigest: "root-a",
    }),
    randomId: () => `id-${++sequence}`,
  });
  const suspension = registry.suspend(owner, { surfaceInstanceId: "surface-a" });
  const binding = await openAndCommit(registry, owner, { projectId: "project-a", suspension });
  const session = registry.openProjectSession(owner, binding.binding);
  const execute = vi.fn(async (invocation: { capability: { id: string }; input: unknown }, options: unknown) => ({
    capabilityId: invocation.capability.id,
    input: invocation.input,
    options,
  }));
  return {
    execute,
    adapter: createPiPhase4SurfaceTransportAdapter({
      registry,
      session,
      requestId: "request-a",
      executor: { execute } as never,
    }),
  };
}

describe("Phase 4 Surface Pi transports", () => {
  it("translates media and export reads into strict project-bound canonical invocations", async () => {
    const test = await setup();
    const signal = new AbortController().signal;

    await expect(test.adapter.tryExecuteRead({
      toolCallId: "media-a",
      toolName: "search_media",
      args: { query: "shot", kinds: ["video"], limit: 4 },
    }, signal)).resolves.toMatchObject({
      ok: true,
      result: {
        capabilityId: "asset.read",
        input: { operation: "search_media", query: "shot", kinds: ["video"], limit: 4 },
      },
    });
    expect(test.execute.mock.calls[0]?.[0]).toMatchObject({
      target: { kind: "asset", assetIds: [] },
      preconditions: {},
    });

    await expect(test.adapter.tryExecuteRead({
      toolCallId: "export-read-a",
      toolName: "inspect_export_job",
      args: { jobId: "job-a" },
    }, signal)).resolves.toMatchObject({
      ok: true,
      result: {
        capabilityId: "export.read",
        input: { operation: "inspect_export_job", jobId: "job-a" },
      },
    });
    expect(test.execute.mock.calls[1]?.[0]).toMatchObject({
      target: { kind: "export", jobId: "job-a" },
      preconditions: {},
    });

    await expect(test.adapter.tryExecuteRead({
      toolCallId: "invalid-a",
      toolName: "inspect_export_job",
      args: { jobId: "job-a", hidden: true },
    }, signal)).resolves.toMatchObject({ ok: false, code: "capability_input_invalid" });
    await expect(test.adapter.tryExecuteRead({
      toolCallId: "unknown-a",
      toolName: "unknown_tool",
      args: {},
    }, signal)).resolves.toBeNull();
  });

  it("freezes one export target before approval and forwards only exact Host approval authority", async () => {
    const test = await setup();
    const signal = new AbortController().signal;
    const prepared = await test.adapter.prepareWrite({
      toolCallId: "export-write-a",
      toolName: "export_timeline",
      args: { expectedRevision: "revision-a", resolution: "1080p", quality: "standard" },
    }, signal);
    expect(prepared?.invocation).toMatchObject({
      input: {
        operation: "export_timeline",
        expectedRevision: "revision-a",
        resolution: "1080p",
        quality: "standard",
      },
      target: { kind: "export", timelineRevision: "revision-a" },
      preconditions: { timeline: { revision: "revision-a" } },
    });
    const approval = {
      receiptProposalId: "receipt-a",
      approvalId: "approval-a",
      actionHash: prepared!.invocation.actionHash,
    };
    await expect(test.adapter.executeWrite(prepared!, approval, signal)).resolves.toMatchObject({
      ok: true,
      result: { capabilityId: "export.write" },
    });
    expect(test.execute).toHaveBeenLastCalledWith(prepared!.invocation, { signal, approval });
  });

  it("fails closed after disposal and on pre-cancelled preparation", async () => {
    const test = await setup();
    const controller = new AbortController();
    controller.abort();
    await expect(test.adapter.prepareWrite({
      toolCallId: "cancelled-a",
      toolName: "cancel_export_job",
      args: { jobId: "job-a" },
    }, controller.signal)).rejects.toMatchObject({ code: "capability_cancelled" });

    test.adapter.dispose();
    await expect(test.adapter.tryExecuteRead({
      toolCallId: "read-after-dispose",
      toolName: "inspect_export_job",
      args: { jobId: "job-a" },
    }, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: "surface_port_unavailable",
    });
  });
});

// 真模型那几次：Agent 拿画布给的编号去查素材库，只收到「这一步没做成」和一句付费提醒，就停下来问人了。
describe("looking up an id the media library does not have", () => {
  const session = createProjectSessionTestHarness();
  const runtime = { listProjectAssets: async () => [] } as unknown as MediaToolRuntime;
  afterEach(() => useGenerationCanvasStore.setState({ nodes: [] }));

  /** 窗口里抛出来的话，一路走到 Agent 收到的那句。 */
  async function whatTheAgentReads(assetId: string, projectId = "project-a") {
    await session.open("project-a");
    useGenerationCanvasStore.setState({ nodes: [{
      id: "node-d", kind: "video", title: "备选", position: { x: 0, y: 0 },
      result: { id: "node-d-r1", type: "video", url: "nomi-local://project-a/assets/d.mp4", createdAt: 1 },
    }] });
    const { adapter, execute } = await setup();
    execute.mockImplementation(async () => unwrapSurfacePortIpcResponse(
      await settleSurfacePortHandler(() => applyMediaToolCall("inspect_media", { assetId, projectId }, runtime))));
    const tool = createExtendedLaneTools({ execute: async (call, signal) =>
      await adapter.tryExecuteRead({ ...call, toolName: "inspect_media" }, signal) ?? { ok: false, code: "none", message: "none" },
    }).find(({ name }) => name === "look_at_media")!;
    const error = await Promise.resolve(tool.execute({ assetId }, { toolCallId: "look", signal: new AbortController().signal } as never)).catch((thrown: unknown) => thrown);
    return (error as { failure: { code: string; message: string; nextAction: string } }).failure;
  }

  it.each([
    ["node-d-r1", "node-d-r1 is a version of canvas shot node-d \"备选\""],
    ["node-d", "node-d is canvas shot node-d \"备选\""],
    ["node-d:node-d-r1", "node-d:node-d-r1 is a version of canvas shot node-d \"备选\""],
  ])("says which canvas shot %s is and where its id goes", async (assetId, which) => {
    const failure = await whatTheAgentReads(assetId);
    expect(failure.code).toBe("media_not_found");
    expect(failure.message).toContain(which);
    expect(failure.message).toContain(`write ${assetId} as sourceId in edit_timeline`);
    expect(JSON.stringify(failure)).not.toMatch(/paid|approval|capability_execution_failed/i);
  });

  it("says an id that exists nowhere was not found, and does not call it a canvas shot", async () => {
    const failure = await whatTheAgentReads("node-zzz");
    expect(failure.code).toBe("media_not_found");
    expect(failure.message).toContain("Nothing is called node-zzz");
    expect(failure.message).not.toMatch(/canvas shot|sourceId/);
    expect(JSON.stringify(failure)).not.toMatch(/paid|approval|capability_execution_failed/i);
  });

  it("does not recognise a shot of the open project when another project is searched", async () => {
    expect((await whatTheAgentReads("node-d-r1", "project-b")).message).toContain("Nothing is called node-d-r1");
  });
});
