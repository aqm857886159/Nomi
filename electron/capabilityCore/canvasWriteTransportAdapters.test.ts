import { describe, expect, it, vi } from "vitest";

import { CANVAS_WRITE_ALIASES } from "../shared/agentCapabilities/canvasWrite";
import type {
  CanvasWriteBatchRawEvidence,
  CanvasWriteRawEvidence,
} from "../shared/agentCapabilities/canvasWriteEvidence";
import { createMainCapabilityExecutorRegistry, type CanvasWritePort } from "./capabilityExecutorRegistry";
import { createCanvasReadSurfaceRegistry, createSurfaceOwnerAuthority } from "./canvasReadSurfaceRegistry";
import { createPiCanvasWriteTransportAdapter } from "./canvasWriteTransportAdapters";
import { openAndCommit } from "./canvasReadSurfaceTestSupport";

const RAW_EVIDENCE: CanvasWriteRawEvidence = {
  node: {
    id: "node-real",
    kind: "image",
    title: "Shot",
    prompt: "old prompt",
    categoryId: "shots",
    groupId: null,
    model: { modelKey: "model-a", vendorKey: "vendor-a", archetypeId: null, modeId: null, variantId: null },
    currentResult: null,
  },
  groups: [],
};

const DELETE_RAW_EVIDENCE: CanvasWriteBatchRawEvidence = {
  nodes: [{
    id: "node-real", kind: "image", title: "Shot", prompt: "old",
    categoryId: "shots", groupId: null, position: { x: 0, y: 0 },
    model: RAW_EVIDENCE.node.model, currentResult: null,
  }],
  edges: [], groups: [], resolvedReferences: [{ requestedId: "node-real", nodeId: "node-real" }],
};

async function setup(rawEvidence: unknown = RAW_EVIDENCE) {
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
  const capture = vi.fn(async () => structuredClone(rawEvidence));
  const write = vi.fn<CanvasWritePort["write"]>(async ({ input, receiptProposalId }) => {
    const operation = (input as { operation?: string }).operation;
    if (
      operation === "propose_storyboard_plan" ||
      operation === "create_staging_reference" ||
      operation === "create_camera_move"
    ) {
      return {
        applied: true,
        proposalId: receiptProposalId,
        changeId: `canvas:v1:${receiptProposalId}`,
        operation,
        result: { persisted: true, operation },
        reconciliation: { ok: true, deviationCount: 0 },
      };
    }
    return operation === "tidy_canvas"
      ? {
          applied: true,
          proposalId: receiptProposalId,
          changeId: `canvas:v1:${receiptProposalId}`,
          operation: "tidy_canvas",
          affectedNodeIds: ["node-real"],
          categoryId: "shots",
          nodeCount: 1,
          reconciliation: { ok: true, deviationCount: 0 },
        }
      : {
          applied: true,
          proposalId: receiptProposalId,
          changeId: `canvas:v1:${receiptProposalId}`,
          operation: "set_node_prompt",
          affectedNodeIds: ["node-real"],
          reconciliation: { ok: true, deviationCount: 0 },
        };
  });
  const port: CanvasWritePort = { capture, write };
  const executor = createMainCapabilityExecutorRegistry({
    resolveCanvasReadPort: async () => ({ read: async () => ({}) }),
    resolveCanvasWritePort: async () => port,
  });
  return {
    capture,
    write,
    remount: async () => {
      const next = registry.suspend(owner, { surfaceInstanceId: "surface-a" });
      await openAndCommit(registry, owner, { projectId: "project-a", suspension: next });
    },
    adapter: createPiCanvasWriteTransportAdapter({
      registry,
      session,
      requestId: "request-a",
      surfacePortRuntime: { createCanvasWritePort: () => port },
      executor,
    }),
  };
}

describe("canvas.write Pi transport", () => {
  it("routes the resident nomi_canvas_maintenance alias through the irreversible delete transport", async () => {
    const test = await setup(DELETE_RAW_EVIDENCE);
    const prepared = await test.adapter.prepare(
      {
        toolCallId: "tool-delete",
        toolName: "nomi_canvas_maintenance",
        args: { operation: "delete_canvas_nodes", nodeIds: ["node-real"] },
      },
      new AbortController().signal,
    );

    expect(prepared?.invocation.input).toEqual({
      operation: "delete_canvas_nodes",
      nodeIds: ["node-real"],
    });
    expect(prepared?.invocation.target).toEqual({ kind: "canvas", nodeIds: ["node-real"] });
  });

  it("prepares tidy_canvas through the same verified write transport", async () => {
    const batchEvidence: CanvasWriteBatchRawEvidence = {
      nodes: [
        {
          id: "node-real",
          kind: "image",
          title: "Shot",
          prompt: "old",
          categoryId: "shots",
          groupId: null,
          position: { x: 0, y: 0 },
          model: RAW_EVIDENCE.node.model,
          currentResult: null,
        },
      ],
      edges: [],
      groups: [],
      resolvedReferences: [],
    };
    const test = await setup(batchEvidence);
    const signal = new AbortController().signal;
    const prepared = await test.adapter.prepare(
      {
        toolCallId: "tool-tidy",
        toolName: "tidy_canvas",
        args: { categoryId: "shots" },
      },
      signal,
    );
    expect(test.capture).toHaveBeenCalledWith({
      operation: "tidy_canvas",
      input: { operation: "tidy_canvas", categoryId: "shots" },
      signal,
    });
    expect(prepared?.invocation.target).toEqual({ kind: "canvas", nodeIds: ["node-real"] });
    const approval = {
      receiptProposalId: "receipt-tidy",
      approvalId: "approval-tidy",
      actionHash: prepared!.invocation.actionHash,
    };
    await expect(test.adapter.execute(prepared!, approval, signal)).resolves.toMatchObject({
      ok: true,
      result: { operation: "tidy_canvas", proposalId: "receipt-tidy", categoryId: "shots", nodeCount: 1 },
    });
  });

  it("captures raw evidence before minting and dispatches one main-authorized write", async () => {
    const test = await setup();
    const signal = new AbortController().signal;
    const prepared = await test.adapter.prepare(
      {
        toolCallId: "tool-a",
        toolName: CANVAS_WRITE_ALIASES.setNodePrompt,
        args: { nodeId: "client-alias", prompt: "new prompt" },
      },
      signal,
    );

    expect(test.capture).toHaveBeenCalledWith({ operation: "set_node_prompt", nodeId: "client-alias", signal });
    expect(prepared?.invocation.input).toEqual({
      operation: "set_node_prompt",
      nodeId: "node-real",
      prompt: "new prompt",
    });
    expect(prepared?.invocation.target).toEqual({ kind: "canvas", nodeIds: ["node-real"] });
    expect(prepared?.invocation.preconditions.nodes).toEqual([
      { nodeId: "node-real", contentHash: expect.stringMatching(/^sha256-[a-f0-9]{64}$/) },
    ]);

    const approval = {
      receiptProposalId: "receipt-a",
      approvalId: "approval-a",
      actionHash: prepared!.invocation.actionHash,
    };
    await expect(test.adapter.execute(prepared!, approval, signal)).resolves.toEqual({
      ok: true,
      result: {
        applied: true,
        proposalId: "receipt-a",
        changeId: "canvas:v1:receipt-a",
        operation: "set_node_prompt",
        affectedNodeIds: ["node-real"],
        reconciliation: { ok: true, deviationCount: 0 },
      },
      silent: true,
    });
    expect(test.write).toHaveBeenCalledWith({
      input: prepared!.invocation.input,
      target: prepared!.invocation.target,
      preconditions: prepared!.invocation.preconditions,
      ...approval,
      signal: expect.any(AbortSignal),
    });
  });

  it("routes storyboard-side aliases through the canonical approved write path", async () => {
    const batchEvidence: CanvasWriteBatchRawEvidence = {
      nodes: [
        {
          id: "node-real",
          kind: "video",
          title: "Shot",
          prompt: "old",
          categoryId: "shots",
          groupId: null,
          position: { x: 0, y: 0 },
          model: RAW_EVIDENCE.node.model,
          currentResult: null,
        },
      ],
      edges: [],
      groups: [],
      resolvedReferences: [{ requestedId: "node-real", nodeId: "node-real" }],
    };
    const test = await setup(batchEvidence);
    const signal = new AbortController().signal;
    const prepared = await test.adapter.prepare(
      {
        toolCallId: "tool-camera",
        toolName: "create_camera_move",
        args: { shotClientId: "node-real", move: "push_in" },
      },
      signal,
    );
    expect(prepared?.invocation.target).toEqual({ kind: "canvas", nodeIds: ["node-real"] });
    const approval = {
      receiptProposalId: "receipt-camera",
      approvalId: "approval-camera",
      actionHash: prepared!.invocation.actionHash,
    };
    await expect(test.adapter.execute(prepared!, approval, signal)).resolves.toMatchObject({
      ok: true,
      result: {
        applied: true,
        operation: "create_camera_move",
        result: { persisted: true, operation: "create_camera_move" },
      },
    });
    expect(test.write).toHaveBeenCalledTimes(1);
  });

  it("re-prepares an approved generation card with vendor and variant fields", async () => {
    const batchEvidence: CanvasWriteBatchRawEvidence = {
      nodes: [
        {
          id: "node-real",
          kind: "video",
          title: "Shot",
          prompt: "old",
          categoryId: "shots",
          groupId: null,
          position: { x: 0, y: 0 },
          model: { modelKey: null, vendorKey: null, archetypeId: null, modeId: null, variantId: null },
          currentResult: null,
        },
      ],
      edges: [],
      groups: [],
      resolvedReferences: [],
    };
    const test = await setup(batchEvidence);
    const signal = new AbortController().signal;
    const originalCall = {
      toolCallId: "tool-generation-card",
      toolName: "create_canvas_nodes",
      args: {
        summary: "Create a generation card",
        nodes: [{
          clientId: "video-1",
          kind: "video",
          title: "Shot",
          prompt: "original prompt",
          model: "seedance-2@kie",
          modeId: "t2v",
          variantId: "standard",
          params: { resolution: "720p" },
        }],
      },
    };
    const prepared = await test.adapter.prepare(originalCall, signal);
    expect(prepared).not.toBeNull();

    const editedArgs = {
      ...originalCall.args,
      nodes: [{ ...originalCall.args.nodes[0], prompt: "edited prompt", variantId: "fast" }],
    };
    const effective = await test.adapter.prepare({ ...originalCall, args: editedArgs }, signal);
    expect(effective).not.toBeNull();
    expect(effective!.invocation.input).toMatchObject({
      operation: "create_canvas_nodes", nodes: editedArgs.nodes,
    });
    expect(test.capture).toHaveBeenCalledTimes(2);
  });

  it("executes after the prepare-time captured port is retired by a new surface epoch", async () => {
    const test = await setup();
    const signal = new AbortController().signal;
    const prepared = await test.adapter.prepare(
      {
        toolCallId: "tool-live",
        toolName: CANVAS_WRITE_ALIASES.setNodePrompt,
        args: { nodeId: "client-alias", prompt: "new prompt" },
      },
      signal,
    );
    await test.remount();
    await expect(
      test.adapter.execute(
        prepared!,
        {
          receiptProposalId: "receipt-live",
          approvalId: "approval-live",
          actionHash: prepared!.invocation.actionHash,
        },
        signal,
      ),
    ).resolves.toMatchObject({ ok: true, result: { operation: "set_node_prompt" } });
    expect(test.write).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed raw evidence and mismatched approval authority before execute dispatch", async () => {
    const malformed = await setup({ node: { id: "node-real" }, groups: [] });
    const signal = new AbortController().signal;
    await expect(
      malformed.adapter.prepare(
        {
          toolCallId: "tool-a",
          toolName: CANVAS_WRITE_ALIASES.setNodePrompt,
          args: { nodeId: "node-real", prompt: "new" },
        },
        signal,
      ),
    ).rejects.toMatchObject({ code: "capability_input_invalid" });

    const test = await setup();
    const prepared = await test.adapter.prepare(
      {
        toolCallId: "tool-a",
        toolName: CANVAS_WRITE_ALIASES.setNodePrompt,
        args: { nodeId: "node-real", prompt: "new" },
      },
      signal,
    );
    await expect(
      test.adapter.execute(
        prepared!,
        {
          receiptProposalId: "receipt-a",
          approvalId: "approval-a",
          actionHash: "forged",
        },
        signal,
      ),
    ).resolves.toMatchObject({ ok: false, code: "capability_authority_invalid" });
    expect(test.write).not.toHaveBeenCalled();
  });
});

it('publishes a safe actionable import failure without raw renderer messages', async () => {
  const test = await setup();
  const signal = new AbortController().signal;
  const prepared = await test.adapter.prepare({
    toolCallId: 'failure', toolName: CANVAS_WRITE_ALIASES.setNodePrompt,
    args: { nodeId: 'node-real', prompt: 'new prompt' },
  }, signal);
  test.write.mockRejectedValue(Object.assign(new Error('/private/provider-token'), {
    code: 'capability_execution_failed', reason: 'no-disk-space',
  }));
  const result = await test.adapter.execute(prepared!, {
    receiptProposalId: 'receipt', approvalId: 'approval', actionHash: prepared!.invocation.actionHash,
  }, signal);
  expect(result).toEqual({ ok: false, code: 'capability_execution_failed', reason: 'no-disk-space',
    message: 'The artifact could not be saved because the project disk has insufficient free space.' });
  expect(JSON.stringify(result)).not.toContain('private');
});

// 3D-BOX：director.write 走同一个适配器、同一个主进程执行器、同一个渲染端写口。
// 真机首跑抓到执行器的契约白名单漏了它（capability_unsupported），这条从 prepare 一路走到 execute 钉住它。
describe("director.write Pi transport (3D-BOX)", () => {
  const PLAN = {
    scene: { environment: "day", template: "room", tags: [] },
    actors: [{ id: "reader", kind: "person", desc: "读者", placement: { relation: "at", ref: "s1-room-floor" } }],
    shots: [{ id: "wide", window: [0, 3], transitionIn: "cut", subject: "reader", size: "全景", angle: "front", height: "eye", move: { kind: "static" } }],
  };

  it("prepares, mints and executes create_director_plan through the canvas write port", async () => {
    const test = await setup(DELETE_RAW_EVIDENCE);
    test.write.mockImplementation(async ({ receiptProposalId }) => ({
      applied: true, proposalId: receiptProposalId, changeId: `canvas:v1:${receiptProposalId}`, operation: "create_director_plan",
      directorNodeId: "node-director", revision: "dplan-0123456789abcdef", unchanged: false, plan: PLAN, issues: [], cuts: [],
      touched: ["shot:wide"], reorderedOverrides: [], changedEntities: [], preview: { status: "rendering", targetNodeId: "node-real" },
    }));
    const signal = new AbortController().signal;
    const prepared = await test.adapter.prepare(
      { toolCallId: "tool-d", toolName: "director.write", args: { operation: "create_director_plan", shotNodeId: "node-real", plan: PLAN } },
      signal,
    );
    expect(test.capture).toHaveBeenCalledWith(expect.objectContaining({ operation: "create_director_plan" }));
    expect(prepared?.invocation.capability.id).toBe("director.write");
    expect(prepared?.invocation.target).toEqual({ kind: "canvas", nodeIds: ["node-real"] });
    const approval = { receiptProposalId: "receipt-d", approvalId: "approval-d", actionHash: prepared!.invocation.actionHash };
    const decision = await test.adapter.execute(prepared!, approval, signal);
    expect(decision).toMatchObject({ ok: true, result: { applied: true, operation: "create_director_plan", directorNodeId: "node-director", changeId: "canvas:v1:receipt-d" } });
  });

  it("projects canonical shotNodeId onto both shotId and shotNodeId approval display args", async () => {
    const { projectCanonicalCanvasDisplayArgs } = await import("./canvasWriteTransportAdapters");
    const { directorWriteSemanticInputSchema } = await import("../shared/agentCapabilities/directorWrite");
    const canonical = directorWriteSemanticInputSchema.parse({ operation: "create_director_plan", shotNodeId: "node-real", plan: PLAN });
    expect(projectCanonicalCanvasDisplayArgs({ shotId: "shot-8", scene: PLAN.scene }, canonical)).toEqual({
      shotId: "node-real", scene: PLAN.scene,
    });
    expect(projectCanonicalCanvasDisplayArgs({ shotNodeId: "shot-8" }, canonical)).toEqual({ shotNodeId: "node-real" });
    expect(projectCanonicalCanvasDisplayArgs({ scene: PLAN.scene }, canonical)).toEqual({ scene: PLAN.scene });
  });
});
