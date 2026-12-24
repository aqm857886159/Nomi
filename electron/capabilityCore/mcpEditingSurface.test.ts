import { desktopT } from '../desktopStrings';
import { afterEach, describe, expect, it, vi } from "vitest";

import { MCP_CAPABILITY_RESOLVER } from "./mcpCapabilityProjection";
import { createMcpProtocol } from "./mcpProtocol";

describe("M2 semantic editing surface", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("exposes standalone editing intents through the MCP resolver", () => {
    expect(MCP_CAPABILITY_RESOLVER.list().map((tool) => tool.name)).toEqual(expect.arrayContaining([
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
      "nomi_read", "nomi_timeline_edit", "nomi_export_job", "nomi_media_query",
    ]));
    expect(listed?.result?.tools?.map(({ name }) => name)).not.toContain("nomi_timeline_read");
    protocol.dispose();
  });

  it.each([
    ["zh-CN", desktopT("mcp.timelineReadHint", {}, "zh-CN")],
    ["en", desktopT("mcp.timelineReadHint", {}, "en")],
  ] as const)("rejects the retired timeline name with migration guidance in %s", async (locale, hint) => {
    const frames: unknown[] = [];
    const invoke = vi.fn();
    const protocol = createMcpProtocol({ send: frame => frames.push(frame), isAppOpen: () => true, invoke, getLocale: () => locale });
    try {
      protocol.handleIncoming({ jsonrpc: "2.0", id: 1, method: "tools/call",
        params: { name: "nomi_timeline_read", arguments: { leaseHandle: "lease-a" } } });
      await vi.waitFor(() => expect(frames).toHaveLength(1));
      expect(frames[0]).toMatchObject({ error: { code: -32602, message: expect.stringContaining(hint), data: { nextAction: hint } } });
      expect(invoke).not.toHaveBeenCalled();
    } finally { protocol.dispose(); }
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
    const invoke = vi.fn(async (method: string) => {
      if (method === "document.write-target") return { projectName: "Project A" };
      throw new Error("document write failed");
    });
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
    const invoke = vi.fn(async (_method: string) => ({ applied: true, projectName: "Project A" }));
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
      result: { content: [{ text: desktopT('document.denied', {}, 'en') }] },
    });
    expect(invoke.mock.calls.map(([method]) => method)).toEqual(["document.write-target"]);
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
    const invoke = vi.fn(async (_method: string) => ({ applied: true, projectName: "Project A" }));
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
    expect(invoke.mock.calls.map(([method]) => method)).toEqual(["document.write-target"]);
    protocol.dispose();
  });
});
