import { describe, expect, it, vi } from "vitest";

import { projectForModel } from "../shared/agentCapabilities/capabilityErrorProjection";
import { TIMELINE_REFUSAL_CODES } from "../shared/timeline/timelineOperations";
import type { TimelineReadPort, TimelineWritePort } from "./capabilityExecutorRegistry";
import { createMainCapabilityExecutorRegistry } from "./capabilityExecutorRegistry";
import { createCanvasReadSurfaceRegistry, createSurfaceOwnerAuthority } from "./canvasReadSurfaceRegistry";
import {
  createPiTimelineReadTransportAdapter,
  createPiTimelineWriteTransportAdapter,
} from "./timelineTransportAdapters";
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
  const read = vi.fn<TimelineReadPort["read"]>(async ({ input }) => {
    const semanticInput = input as { operation: string; startFrame?: number; endFrame?: number };
    if (semanticInput.operation === "inspect_timeline_range") {
      return {
        operation: semanticInput.operation,
        revision: "deadbeef",
        startFrame: semanticInput.startFrame,
        endFrame: semanticInput.endFrame,
        pictures: [], sounds: [],
        textClips: [],
      };
    }
    return {
      operation: "read_timeline",
      revision: "deadbeef",
      aspectRatio: "16:9",
      fps: 30,
      scale: 1,
      playheadFrame: 0,
      durationFrames: 0,
      valid: true,
      pictures: [], sounds: [],
      textClips: [],
      transitions: [],
    };
  });
  const write = vi.fn<TimelineWritePort["write"]>(async ({ input }) => ({
    operation: (input as { operation: "apply_edit_plan" | "undo_timeline_edit" }).operation,
    ok: true,
    revision: "cafebabe",
    applied: true,
    replayed: false,
    changeId: "timeline:v1:receipt-a",
  }));
  const executor = createMainCapabilityExecutorRegistry({
    resolveCanvasReadPort: async () => ({ read: async () => ({}) }),
    resolveTimelineReadPort: async () => ({ read }),
    resolveTimelineWritePort: async () => ({ write }),
  });
  return {
    read,
    write,
    readAdapter: createPiTimelineReadTransportAdapter({ registry, session, requestId: "request-a", executor }),
    writeAdapter: createPiTimelineWriteTransportAdapter({ registry, session, requestId: "request-a", executor }),
  };
}

describe("timeline capability Pi transports", () => {
  it("binds a preview to its requested range and verified project", async () => {
    const test = await setup();
    const preview = {
      operation: "preview_timeline", revision: "abc", projectId: "project-a", aspectRatio: "16:9", fps: 30,
      startFrame: 30, endFrame: 80, captionsChecked: 0, findings: [], findingsOmitted: 0,
      picture: { given: true, width: 768, height: 432, cells: [{ frame: 79 }], image: { type: "image", mimeType: "image/jpeg", data: "/9j/2Q==" } },
    };
    test.read.mockResolvedValueOnce(preview).mockResolvedValueOnce({ ...preview, startFrame: 0 })
      .mockResolvedValueOnce({ ...preview, endFrame: 91 }).mockResolvedValueOnce({ ...preview, projectId: "project-b" });
    const read = (toolCallId: string) => test.readAdapter.tryExecute({
      toolCallId, toolName: "preview_timeline", args: { startFrame: 30, endFrame: 90 },
    }, new AbortController().signal);
    await expect(read("current")).resolves.toMatchObject({ ok: true, result: preview });
    for (const id of ["stale-start", "stale-end", "stale-project"]) {
      await expect(read(id)).resolves.toMatchObject({ ok: false, code: "capability_output_invalid" });
    }
  });

  it("accepts the empty read alias and refuses a caller-supplied semantic operation field", async () => {
    const test = await setup();
    const signal = new AbortController().signal;
    await expect(test.readAdapter.tryExecute({ toolCallId: "empty-read", toolName: "read_timeline", args: {} }, signal))
      .resolves.toMatchObject({ ok: true, result: { operation: "read_timeline", revision: "deadbeef" } });
    await expect(test.readAdapter.tryExecute({ toolCallId: "bound-field", toolName: "read_timeline",
      args: { operation: "read_timeline" } }, signal))
      .resolves.toMatchObject({ ok: false, code: "capability_input_invalid" });
    expect(test.read).toHaveBeenCalledOnce();
  });

  it("auto-executes a strict read alias through one verified Timeline port", async () => {
    const test = await setup();
    const signal = new AbortController().signal;
    await expect(test.readAdapter.tryExecute({
      toolCallId: "tool-read",
      toolName: "inspect_timeline_range",
      args: { startFrame: 12, endFrame: 24 },
    }, signal)).resolves.toMatchObject({
      ok: true,
      result: { operation: "inspect_timeline_range", revision: "deadbeef" },
      silent: true,
    });
    expect(test.read).toHaveBeenCalledWith({
      input: { operation: "inspect_timeline_range", startFrame: 12, endFrame: 24 },
      target: { kind: "timeline", clipIds: [] },
      preconditions: {},
      signal: expect.any(AbortSignal),
    });
    await expect(test.readAdapter.tryExecute({
      toolCallId: "tool-invalid",
      toolName: "read_timeline",
      args: { hidden: true },
    }, signal)).resolves.toMatchObject({ ok: false, code: "capability_input_invalid" });
  });

  it("mints target/revision authority and rejects a forged approval before write dispatch", async () => {
    const test = await setup();
    const signal = new AbortController().signal;
    const plan = {
      planId: "plan-a",
      baseRevision: "deadbeef",
      summary: "Move clip A",
      operations: [{ kind: "move" as const, clipId: "clip-a", startFrame: 48 }],
    };
    const prepared = await test.writeAdapter.prepare({
      toolCallId: "tool-write",
      toolName: "apply_edit_plan",
      args: plan,
    }, signal);
    expect(prepared?.invocation.input).toEqual({ operation: "apply_edit_plan", ...plan });
    expect(prepared?.invocation.target).toEqual({ kind: "timeline", clipIds: ["clip-a"] });
    expect(prepared?.invocation.preconditions).toEqual({ timeline: { revision: "deadbeef" } });

    await expect(test.writeAdapter.execute(prepared!, {
      receiptProposalId: "receipt-a",
      approvalId: "approval-a",
      actionHash: "forged",
    }, signal)).resolves.toMatchObject({ ok: false, code: "capability_authority_invalid" });
    expect(test.write).not.toHaveBeenCalled();

    const approval = {
      receiptProposalId: "receipt-a",
      approvalId: "approval-a",
      actionHash: prepared!.invocation.actionHash,
    };
    await expect(test.writeAdapter.execute(prepared!, approval, signal)).resolves.toMatchObject({
      ok: true,
      result: { operation: "apply_edit_plan", revision: "cafebabe" },
    });
    expect(test.write).toHaveBeenCalledWith({
      input: prepared!.invocation.input,
      target: prepared!.invocation.target,
      preconditions: prepared!.invocation.preconditions,
      ...approval,
      signal: expect.any(AbortSignal),
    });

    test.write.mockResolvedValueOnce({
      operation: "apply_edit_plan",
      ok: true,
      revision: "cafebabe",
      planId: "plan-a",
      summary: "Move clip A",
      applied: false,
      replayed: true,
      validateOnly: true,
      baseRevision: "deadbeef",
      appliedOperationCount: 1,
      diagnostics: [],
      changeId: "timeline:v1:receipt-a",
    });
    await expect(test.writeAdapter.execute(prepared!, approval, signal)).resolves.toMatchObject({
      ok: true,
      result: { operation: "apply_edit_plan", applied: false, replayed: true },
    });
  });

  it("fails closed on injected, nested, or operation-mismatched renderer results", async () => {
    const test = await setup();
    const signal = new AbortController().signal;
    const call = {
      toolCallId: "tool-read",
      toolName: "inspect_timeline_range",
      args: { startFrame: 0, endFrame: 24 },
    };
    test.read.mockResolvedValueOnce({
      operation: "inspect_timeline_range",
      revision: "deadbeef",
      startFrame: 0,
      endFrame: 24,
      pictures: [], sounds: [],
      textClips: [],
      path: "/private/project-a",
    });
    await expect(test.readAdapter.tryExecute(call, signal)).resolves.toMatchObject({
      ok: false,
      code: "capability_output_invalid",
    });

    test.read.mockResolvedValueOnce({
      operation: "inspect_timeline_range",
      revision: "deadbeef",
      startFrame: 0,
      endFrame: 24,
      pictures: [{ id: "clip-a", type: "video", sourceNodeId: "a", label: "a", startFrame: 0, endFrame: 9, durationFrames: 9, sourceWindow: null, sourceAvailable: true, url: "file:///private.mp4" }],
      sounds: [],
      textClips: [],
    });
    await expect(test.readAdapter.tryExecute(call, signal)).resolves.toMatchObject({
      ok: false,
      code: "capability_output_invalid",
    });

    test.read.mockResolvedValueOnce({
      operation: "read_timeline",
      revision: "deadbeef",
      fps: 30,
      scale: 1,
      playheadFrame: 0,
      durationFrames: 0,
      valid: true,
      pictures: [], sounds: [],
      textClips: [],
      transitions: [],
    });
    await expect(test.readAdapter.tryExecute(call, signal)).resolves.toMatchObject({
      ok: false,
      code: "capability_output_invalid",
    });

    const prepared = await test.writeAdapter.prepare({
      toolCallId: "tool-write",
      toolName: "apply_edit_plan",
      args: {
        planId: "plan-a",
        baseRevision: "deadbeef",
        summary: "Move clip A",
        operations: [{ kind: "move", clipId: "clip-a", startFrame: 48 }],
      },
    }, signal);
    test.write.mockResolvedValueOnce({
      operation: "apply_edit_plan",
      ok: true,
      revision: "cafebabe",
      applied: true,
      replayed: false,
      timeline: { url: "file:///private.mp4" },
    });
    await expect(test.writeAdapter.execute(prepared!, {
      receiptProposalId: "receipt-a",
      approvalId: "approval-a",
      actionHash: prepared!.invocation.actionHash,
      // The write was dispatched before its reply failed validation: the edit may already be applied,
      // so the adapter must publish an unresolved receipt, never a definite failure the model would retry.
    }, signal)).resolves.toMatchObject({ ok: false, code: "capability_receipt_unresolved" });
  });

  it("preserves undo_conflict for the Agent instead of collapsing it to capability_execution_failed", async () => {
    const test = await setup();
    const signal = new AbortController().signal;
    const prepared = await test.writeAdapter.prepare({
      toolCallId: "tool-undo",
      toolName: "undo_timeline_edit",
      args: { changeId: "timeline:v1:receipt-a", expectedRevision: "cafebabe" },
    }, signal);
    expect(prepared?.invocation.input).toEqual({
      operation: "undo_timeline_edit",
      changeId: "timeline:v1:receipt-a",
      expectedRevision: "cafebabe",
    });
    test.write.mockResolvedValueOnce({
      operation: "undo_timeline_edit",
      ok: false,
      revision: "cafebabe",
      undone: false,
      code: "undo_conflict",
      changeId: "timeline:v1:receipt-a",
    });
    await expect(test.writeAdapter.execute(prepared!, {
      receiptProposalId: "receipt-undo-conflict",
      approvalId: "approval-undo-conflict",
      actionHash: prepared!.invocation.actionHash,
    }, signal)).resolves.toMatchObject({ ok: false, code: "undo_conflict" });
  });

  it("propagates prepare schema field paths and execute diagnostics (clips_overlap, stale_revision, clip_not_found) instead of bare codes", async () => {
    const test = await setup();
    const signal = new AbortController().signal;

    await expect(test.writeAdapter.prepare({
      toolCallId: "tool-bad-op",
      toolName: "apply_edit_plan",
      args: {
        planId: "plan-bad",
        baseRevision: "rev-1",
        summary: "Bad op",
        operations: [{ kind: "move", clipId: "clip-a" }],
      },
    }, signal)).rejects.toThrow(/operations\.0/);

    const prepared = await test.writeAdapter.prepare({
      toolCallId: "tool-overlap",
      toolName: "apply_edit_plan",
      args: {
        planId: "plan-overlap",
        baseRevision: "rev-1",
        summary: "Move clip A",
        operations: [{ kind: "move", clipId: "clip-a", startFrame: 24 }],
      },
    }, signal);

    test.write.mockResolvedValueOnce({
      operation: "apply_edit_plan",
      ok: false,
      revision: "rev-1",
      applied: false,
      replayed: false,
      code: "clips_overlap",
      diagnostics: [
        { path: "operations.0.startFrame", code: "clips_overlap", severity: "error", message: "Overlaps clip-b at frame 24..72" },
      ],
    });
    const overlapDecision = await test.writeAdapter.execute(prepared!, {
      receiptProposalId: "receipt-overlap",
      approvalId: "approval-overlap",
      actionHash: prepared!.invocation.actionHash,
    }, signal);
    expect(overlapDecision).toMatchObject({
      ok: false,
      code: "clips_overlap",
      diagnostics: [{ path: "operations.0.startFrame", code: "clips_overlap", message: "Overlaps clip-b at frame 24..72" }],
      issues: [{ path: "operations.0.startFrame", kind: "invalid" }],
    });
    expect((overlapDecision as { ok: false; message: string }).message).toContain("Overlaps clip-b");
    expect((overlapDecision as { ok: false; message: string }).message).not.toBe("clips_overlap");

    test.write.mockResolvedValueOnce({
      operation: "apply_edit_plan",
      ok: false,
      revision: "rev-2",
      applied: false,
      replayed: false,
      code: "stale_revision",
      diagnostics: [
        { path: "baseRevision", code: "stale_revision", severity: "error", message: "Expected rev-2, received rev-1" },
      ],
    });
    const staleDecision = await test.writeAdapter.execute(prepared!, {
      receiptProposalId: "receipt-stale",
      approvalId: "approval-stale",
      actionHash: prepared!.invocation.actionHash,
    }, signal);
    expect(staleDecision).toMatchObject({
      ok: false,
      code: "stale_revision",
      diagnostics: [{ path: "baseRevision", code: "stale_revision" }],
    });
    expect((staleDecision as { ok: false; message: string }).message).toContain("Expected rev-2");

    test.write.mockResolvedValueOnce({
      operation: "apply_edit_plan",
      ok: false,
      revision: "rev-2",
      applied: false,
      replayed: false,
      code: "clip_not_found",
      diagnostics: [
        { path: "operations.0.clipId", code: "clip_not_found", severity: "error", message: "Clip clip-missing does not exist" },
      ],
    });
    const missingDecision = await test.writeAdapter.execute(prepared!, {
      receiptProposalId: "receipt-missing",
      approvalId: "approval-missing",
      actionHash: prepared!.invocation.actionHash,
    }, signal);
    expect(missingDecision).toMatchObject({
      ok: false,
      code: "clip_not_found",
      diagnostics: [{ path: "operations.0.clipId", code: "clip_not_found" }],
    });
    expect((missingDecision as { ok: false; message: string }).message).toContain("clip-missing");
  });

  it("carries every refusal in the operation table to the model under its own code, with one next step", async () => {
    const test = await setup();
    const signal = new AbortController().signal;
    const prepared = await test.writeAdapter.prepare({
      toolCallId: "tool-refused",
      toolName: "apply_edit_plan",
      args: { planId: "plan-refused", baseRevision: "rev-1", summary: "Split", operations: [{ kind: "split", clipId: "clip-a", atFrame: 0 }] },
    }, signal);
    expect(TIMELINE_REFUSAL_CODES.length).toBeGreaterThan(40);
    for (const [index, code] of TIMELINE_REFUSAL_CODES.entries()) {
      test.write.mockResolvedValueOnce({
        operation: "apply_edit_plan", ok: false, revision: "rev-1", applied: false, replayed: false, code,
        diagnostics: [{ path: "operation", code, severity: "error", message: `Fact ${index}. Next: do it`, operationIndex: 0 }],
      });
      const decision = await test.writeAdapter.execute(prepared!, {
        receiptProposalId: `receipt-${index}`, approvalId: `approval-${index}`, actionHash: prepared!.invocation.actionHash,
      }, signal);
      expect(decision, code).toMatchObject({ ok: false, code });
      const told = projectForModel({ toolName: "split_clips", ...(decision as { code: string }) });
      expect(told.message, code).toContain(`Fact ${index}. Next: do it`);
      expect(told.nextAction, code).toMatch(/^Fix everything named above/);
    }
  });
});
