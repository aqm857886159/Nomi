import { afterEach, describe, expect, it, vi } from "vitest";

import { MCP_CAPABILITY_RESOLVER } from "./mcpCapabilityProjection";
import { delegatedLocalApproval } from "./mcpPlanTrust";
import { CODEX_WRITES_PROOF_ENV } from "./security";
import { CANVAS_WRITE_OPERATIONS } from "../shared/agentCapabilities/canvasWrite";
import { createMcpProtocol } from "./mcpProtocol";

describe("M2 semantic editing surface", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("covers the canonical canvas and undoable maintenance set while excluding invalid pairs, invalid proofs and unsigned callers", () => {
    for (const operation of CANVAS_WRITE_OPERATIONS) {
      expect(delegatedLocalApproval("claude-code", "canvas.write", operation)).toEqual({ planConfirmed: true });
      expect(delegatedLocalApproval(null, "canvas.write", operation)).toBeUndefined();
    }
    expect(delegatedLocalApproval("cursor", "timeline.write", "undo")).toEqual({ planConfirmed: true });
    expect(delegatedLocalApproval("workbuddy", "canvas.write", "delete_canvas_nodes")).toBeUndefined();
    expect(delegatedLocalApproval("codex", "canvas.delete", "delete_canvas_nodes")).toEqual({ confirmation: true });
    expect(delegatedLocalApproval("codex", "canvas.delete", "undo_canvas_delete")).toEqual({ confirmation: true });
    expect(delegatedLocalApproval("external", "canvas.delete", "delete_canvas_nodes")).toBeUndefined();
    expect(delegatedLocalApproval(null, "canvas.delete", "delete_canvas_nodes")).toBeUndefined();
    for (const proof of ["", "invalid"]) {
      vi.stubEnv(CODEX_WRITES_PROOF_ENV, proof);
      expect(delegatedLocalApproval("claude", "canvas.write", "patch_shots")).toEqual({ planConfirmed: true });
      expect(delegatedLocalApproval("claude", "canvas.delete", "delete_canvas_nodes")).toEqual({ confirmation: true });
      expect(delegatedLocalApproval("codex", "canvas.write", "patch_shots")).toBeUndefined();
      expect(delegatedLocalApproval("codex", "canvas.delete", "delete_canvas_nodes")).toBeUndefined();
    }
  });

  it("advertises the four editing intents through the MCP resolver", () => {
    expect(MCP_CAPABILITY_RESOLVER.list().map((tool) => tool.name)).toEqual(expect.arrayContaining([
      "nomi_timeline_read",
      "nomi_timeline_edit",
      "nomi_export_job",
      "nomi_media_query",
    ]));
  });

  it("returns the semantic intents from the real tools/list handler", async () => {
    const frames: unknown[] = [];
    const protocol = createMcpProtocol({ send: (frame) => frames.push(frame), isAppOpen: () => true, invoke: async () => ({}) });
    protocol.handleIncoming({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
    protocol.handleIncoming({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    for (let index = 0; index < 5; index += 1) await new Promise<void>((resolve) => setImmediate(resolve));
    const listed = frames.find((frame) => (frame as { id?: number }).id === 2) as { result?: { tools?: Array<{ name: string }> } } | undefined;
    expect(listed?.result?.tools?.map(({ name }) => name)).toEqual(expect.arrayContaining([
      "nomi_timeline_read", "nomi_timeline_edit", "nomi_export_job", "nomi_media_query",
    ]));
  });

  it.each(["claude", "codex", "custom-editor"])("delegates reversible writes from authenticated %s without prompts", async client => {
    const frames: unknown[] = [];
    const invoke = vi.fn(async (method: string, { operation }: Record<string, unknown>) => {
      if (method === "document.write") return { applied: true, revision: 2, contentHash: "hash" };
      if (method === "timeline.write") return { operation: "apply_edit_plan", ok: true, applied: true, revision: "rev-2" };
      if (method === "canvas.delete") {
        return operation === "delete_canvas_nodes"
          ? { applied: true, operation, proposalId: "proposal-del", undoToken: "undo-1", deletedNodeIds: ["a"], reconciliation: { ok: true, deviationCount: 0 } }
          : { applied: true, operation, proposalId: "proposal-undo", restoredNodeIds: ["a"], reconciliation: { ok: true, deviationCount: 0 } };
      }
      const receipt = { applied: true, operation, proposalId: "proposal", changeId: "canvas:v1:proposal", reconciliation: { ok: true, deviationCount: 0 } };
      if (operation === "patch_shots") return { ...receipt, changedShotIndexes: [2], changedFields: ["prompt"], result: {} };
      if (operation === "arrange_storyboard_to_timeline") return { ...receipt, result: {} };
      return { ...receipt, affectedNodeIds: ["a", "b"], clientIdToNodeId: { a: "a", b: "b" }, affectedEdgeIds: [], connectedCount: 0, skippedEdges: [] };
    });
    const protocol = createMcpProtocol({ send: frame => frames.push(frame), isAppOpen: () => true, getAuthenticatedClient: () => client, invoke });
    protocol.handleIncoming({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: { elicitation: {} }, clientInfo: { name: "editor", version: "1" } } });
    await vi.waitFor(() => expect(frames).toHaveLength(1));
    const plan = { planId: "preview", baseRevision: "rev-1", summary: "Caption", operations: [{ kind: "text", action: "add", id: "title", style: "caption", text: "Rain", startFrame: 0, endFrame: 60 }] };
    const calls = [
      ["nomi_document_edit", { where: "end", content: "Rain" }, "document.write"],
      ["nomi_timeline_edit", { operation: "apply", plan }, "timeline.write"],
      ["nomi_canvas_edit", { operation: "patch_shots", select: { kind: "indexes", indexes: [2] }, patch: { promptAppend: "Rain" } }, "canvas.write"],
      ["nomi_canvas_edit", { operation: "arrange_storyboard_to_timeline", nodeIds: ["node-v1"] }, "canvas.write"],
      ["nomi_canvas_edit", { operation: "create_canvas_nodes", summary: "Rain", nodes: ["a", "b"].map(clientId => ({ clientId, kind: "image", title: "Shot", prompt: "Rain" })) }, "canvas.write"],
      ["nomi_canvas_maintenance", { operation: "delete_canvas_nodes", nodeIds: ["a"], reason: "tidy" }, "canvas.delete"],
      ["nomi_canvas_maintenance", { operation: "undo_canvas_delete", undoToken: "undo-1" }, "canvas.delete"],
    ] as const;
    for (const [index, [name, args]] of calls.entries()) {
      protocol.handleIncoming({ jsonrpc: "2.0", id: 2 + index, method: "tools/call", params: { name, arguments: { leaseHandle: "lease-a", ...args } } });
    }
    await vi.waitFor(() => expect(frames.length).toBeGreaterThanOrEqual(1 + calls.length));
    expect(frames).not.toContainEqual(expect.objectContaining({ method: "elicitation/create" }));
    for (const [index] of calls.entries()) {
      expect(frames).toContainEqual(expect.objectContaining({ id: 2 + index, result: expect.objectContaining({
        structuredContent: expect.objectContaining({ applied: true }),
      }) }));
    }
    expect(invoke).toHaveBeenCalledTimes(calls.length);
    for (const [, , method] of calls) {
      if (method === "canvas.delete") {
        expect(invoke).toHaveBeenCalledWith(method, expect.objectContaining({ confirmation: true }), expect.anything());
      } else {
        expect(invoke).toHaveBeenCalledWith(method, expect.anything(), expect.objectContaining(method === "document.write" ? { documentConfirmed: true } : { planConfirmed: true }));
      }
    }
    protocol.dispose();
  });

  it("requires a real user confirmation before routing nomi_document_edit", async () => {
    const frames: unknown[] = [];
    const invoke = vi.fn(async () => ({ applied: true, revision: 2, contentHash: "hash" }));
    const protocol = createMcpProtocol({
      send: (frame) => frames.push(frame),
      isAppOpen: () => true,
      invoke,
    });
    protocol.handleIncoming({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: { elicitation: {} },
        clientInfo: { name: "Claude Code", version: "1" },
      },
    });
    protocol.handleIncoming({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "nomi_document_edit",
        arguments: {
          leaseHandle: "lease-a",
          projectId: "project-a",
          where: "end",
          content: "approved document content",
        },
      },
    });

    await vi.waitFor(() => {
      expect(frames).toContainEqual(expect.objectContaining({ method: "elicitation/create" }));
    });
    const elicitation = frames.find((frame) => (frame as { method?: string }).method === "elicitation/create") as { id: unknown };
    protocol.handleIncoming({
      jsonrpc: "2.0",
      id: elicitation.id,
      result: { action: "accept", content: { confirm: true } },
    });
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith(
      "document.write",
      expect.objectContaining({ operation: "append", content: "approved document content" }),
      expect.objectContaining({ documentConfirmed: true }),
    ));
  });

  it("publishes document execution failures as typed tool errors", async () => {
    const frames: unknown[] = [];
    const invoke = vi.fn(async () => { throw new Error("document write failed"); });
    const protocol = createMcpProtocol({ send: (frame) => frames.push(frame), isAppOpen: () => true, invoke });
    protocol.handleIncoming({
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: { elicitation: {} }, clientInfo: { name: "Claude Code", version: "1" } },
    });
    protocol.handleIncoming({
      jsonrpc: "2.0", id: 2, method: "tools/call",
      params: { name: "nomi_document_edit", arguments: { leaseHandle: "lease-a", projectId: "project-a", where: "end", content: "失败也要是工具结果" } },
    });
    await vi.waitFor(() => expect(frames).toContainEqual(expect.objectContaining({ method: "elicitation/create" })));
    const request = frames.find((frame) => (frame as { method?: string }).method === "elicitation/create") as { id: unknown };
    protocol.handleIncoming({ jsonrpc: "2.0", id: request.id, result: { action: "accept", content: { confirm: true } } });
    await vi.waitFor(() => expect(frames).toContainEqual(expect.objectContaining({ id: 2, result: expect.objectContaining({ isError: true }) })));
    expect(frames.find((frame) => (frame as { id?: number }).id === 2)).not.toHaveProperty("error");
    expect(invoke).toHaveBeenCalledWith("document.write", expect.anything(), expect.objectContaining({ documentConfirmed: true }));
    protocol.dispose();
  });

  it("returns a typed denial and never routes document.write when the user refuses", async () => {
    const frames: unknown[] = [];
    const invoke = vi.fn(async () => ({ applied: true }));
    const protocol = createMcpProtocol({ send: (frame) => frames.push(frame), isAppOpen: () => true, invoke, getLocale: () => "en" });
    protocol.handleIncoming({
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: { elicitation: {} }, clientInfo: { name: "Claude Code", version: "1" } },
    });
    protocol.handleIncoming({
      jsonrpc: "2.0", id: 2, method: "tools/call",
      params: { name: "nomi_document_edit", arguments: { leaseHandle: "lease-a", projectId: "project-a", where: "end", content: "拒绝写入" } },
    });
    await vi.waitFor(() => expect(frames).toContainEqual(expect.objectContaining({ method: "elicitation/create" })));
    const request = frames.find((frame) => (frame as { method?: string }).method === "elicitation/create") as { id: unknown };
    protocol.handleIncoming({ jsonrpc: "2.0", id: request.id, result: { action: "decline", content: { confirm: false } } });
    await vi.waitFor(() => expect(frames).toContainEqual(expect.objectContaining({ id: 2, result: expect.objectContaining({ isError: true }) })));
    const response = frames.find((frame) => (frame as { id?: number }).id === 2) as { result?: { structuredContent?: { nomiOutcome?: Record<string, unknown> } } };
    expect(response.result?.structuredContent?.nomiOutcome).toMatchObject({ operation: "document.write", applied: false, denied: true, reason: "declined" });
    expect(frames.find((frame) => (frame as { id?: number }).id === 2)).toMatchObject({
      result: { content: [{ text: "Not applied: the document change was not approved." }] },
    });
    expect(invoke).not.toHaveBeenCalled();
    protocol.dispose();
  });

  it("keeps the existing non-document MCP tool path outside the document confirmation branch", async () => {
    const frames: unknown[] = [];
    const invoke = vi.fn(async () => ({ projects: [] }));
    const protocol = createMcpProtocol({ send: (frame) => frames.push(frame), isAppOpen: () => true, invoke });
    protocol.handleIncoming({
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "Codex", version: "1" } },
    });
    protocol.handleIncoming({
      jsonrpc: "2.0", id: 2, method: "tools/call",
      params: { name: "nomi_read", arguments: { target: "projects" } },
    });
    await vi.waitFor(() => expect(frames).toContainEqual(expect.objectContaining({ id: 2, result: expect.anything() })));
    expect(invoke).toHaveBeenCalledWith("project.list", {}, expect.objectContaining({ call: expect.objectContaining({ tool: 'nomi_read' }) }));
    protocol.dispose();
  });

  it("fails closed with a timeout outcome when the MCP confirmation request expires", async () => {
    vi.useFakeTimers();
    const frames: unknown[] = [];
    const invoke = vi.fn(async () => ({ applied: true }));
    const protocol = createMcpProtocol({ send: (frame) => frames.push(frame), isAppOpen: () => true, invoke });
    protocol.handleIncoming({
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: { elicitation: {} }, clientInfo: { name: "Claude Code", version: "1" } },
    });
    protocol.handleIncoming({
      jsonrpc: "2.0", id: 2, method: "tools/call",
      params: { name: "nomi_document_edit", arguments: { leaseHandle: "lease-a", projectId: "project-a", where: "end", content: "超时不得写入" } },
    });
    await vi.advanceTimersByTimeAsync(300_001);
    await vi.waitFor(() => expect(frames).toContainEqual(expect.objectContaining({ id: 2, result: expect.objectContaining({ isError: true }) })));
    const response = frames.find((frame) => (frame as { id?: number }).id === 2) as { result?: { structuredContent?: { nomiOutcome?: Record<string, unknown> } } };
    expect(response.result?.structuredContent?.nomiOutcome).toMatchObject({ operation: "document.write", applied: false, denied: true, reason: "timeout" });
    expect(invoke).not.toHaveBeenCalled();
    protocol.dispose();
  });
});
