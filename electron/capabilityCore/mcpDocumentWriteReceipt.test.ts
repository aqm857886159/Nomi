import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ProjectAgentProposalReceiptService } from "./projectAgentProposalReceiptStore";
import {
  createProjectAgentProposalReceiptService,
} from "./projectAgentProposalReceiptStore";
import { executeMcpDocumentWriteWithReceipt } from "./mcpDocumentWriteReceipt";

const binding = {
  projectId: "mcp-receipt-project",
  immutableProjectUuid: "11111111-1111-4111-8111-111111111111",
  projectGeneration: 1,
} as const;

const proposalService = (projectRoot: string) => createProjectAgentProposalReceiptService({ projectRoot, binding });

let roots: string[] = [];

function tempProject(): string {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-mcp-document-receipt-"));
  fs.mkdirSync(path.join(projectRoot, ".nomi"), { recursive: true });
  roots.push(projectRoot);
  return projectRoot;
}

afterEach(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  roots = [];
});

describe("MCP document.write durable receipt boundary", () => {
  it("prepares before the real executor and commits the same receipt after applied=true", async () => {
    const service = proposalService(tempProject());
    const execute = vi.fn(async () => ({ applied: true, revision: 2 }));

    const result = await executeMcpDocumentWriteWithReceipt({
      service,
      operation: "append",
      execute,
    });

    expect(result).toEqual({ applied: true, revision: 2 });
    expect(execute).toHaveBeenCalledOnce();
    expect(service.read()).toMatchObject({ revision: 2, lifecycle: "committed", proposal: {
      summary: "MCP document append",
      stepLabels: ["document.write:append"],
    } });
  });

  it.each([
    { label: "timeout", error: Object.assign(new Error("capability_timeout"), { code: "capability_timeout" }) },
    { label: "network failure", error: Object.assign(new Error("capability_execution_failed"), { code: "capability_execution_failed" }) },
  ])("records an undone receipt for a %s before returning the fail-closed error", async ({ error }) => {
    const service = proposalService(tempProject());
    const execute = vi.fn(async () => { throw error; });

    await expect(executeMcpDocumentWriteWithReceipt({ service, operation: "replace", execute }))
      .rejects.toBe(error);
    expect(execute).toHaveBeenCalledOnce();
    expect(service.read()).toMatchObject({ revision: 2, lifecycle: "undone" });
  });

  it("turns an applied=false result into durable undone evidence without claiming success", async () => {
    const service = proposalService(tempProject());

    await expect(executeMcpDocumentWriteWithReceipt({
      service,
      operation: "insert",
      execute: async () => ({ applied: false }),
    })).rejects.toThrow("capability_execution_failed");
    expect(service.read()).toMatchObject({ revision: 2, lifecycle: "undone" });
  });

  it("closes a commit CAS/write failure as undone when the write was not reported applied", async () => {
    const projectRoot = tempProject();
    const backing = proposalService(projectRoot);
    let writes = 0;
    const service = {
      ...backing,
      write: vi.fn((input: Parameters<ProjectAgentProposalReceiptService["write"]>[0]) => {
        writes += 1;
        if (writes === 2) throw new Error("receipt_commit_write_failed");
        return backing.write(input);
      }),
    } as unknown as ProjectAgentProposalReceiptService;

    await expect(executeMcpDocumentWriteWithReceipt({
      service,
      operation: "append",
      execute: async () => ({ applied: true }),
    })).rejects.toThrow("receipt_commit_write_failed");
    expect(backing.read()).toMatchObject({ revision: 2, lifecycle: "undone" });
  });

  it("preserves preparing evidence when its failure transition loses the receipt CAS race", async () => {
    const projectRoot = tempProject();
    const backing = proposalService(projectRoot);
    const service = {
      ...backing,
      transition: vi.fn(() => { throw new Error("revision_conflict"); }),
    } as unknown as ProjectAgentProposalReceiptService;

    await expect(executeMcpDocumentWriteWithReceipt({
      service,
      operation: "append",
      execute: async () => { throw new Error("provider disconnected"); },
    })).rejects.toThrow("provider disconnected");
    expect(backing.read()).toMatchObject({ revision: 1, lifecycle: "preparing" });
    expect(service.transition).toHaveBeenCalledOnce();
  });

  it("fails before dispatch when the service read is stale, preserving the existing receipt", async () => {
    const projectRoot = tempProject();
    const backing = proposalService(projectRoot);
    await executeMcpDocumentWriteWithReceipt({
      service: backing,
      operation: "append",
      execute: async () => ({ applied: true }),
    });
    const service = {
      ...backing,
      read: vi.fn(() => null),
    } as unknown as ProjectAgentProposalReceiptService;
    const execute = vi.fn(async () => ({ applied: true }));

    await expect(executeMcpDocumentWriteWithReceipt({ service, operation: "append", execute }))
      .rejects.toMatchObject({
        code: "revision_conflict",
        message: "Another write to this script just updated it. Wait a moment, read the script to see the latest content, then send your write again.",
      });
    expect(execute).not.toHaveBeenCalled();
    expect(backing.read()).toMatchObject({ revision: 2, lifecycle: "committed" });
  });

  it("wraps a commit-time revision_conflict with actionable retry guidance while preserving code", async () => {
    const projectRoot = tempProject();
    const backing = proposalService(projectRoot);
    let writes = 0;
    const service = {
      ...backing,
      write: vi.fn((input: Parameters<ProjectAgentProposalReceiptService["write"]>[0]) => {
        writes += 1;
        if (writes === 2) throw Object.assign(new Error("revision_conflict"), { code: "revision_conflict" });
        return backing.write(input);
      }),
    } as unknown as ProjectAgentProposalReceiptService;

    await expect(executeMcpDocumentWriteWithReceipt({
      service,
      operation: "append",
      execute: async () => ({ applied: true }),
    })).rejects.toMatchObject({
      code: "revision_conflict",
      message: expect.stringMatching(/wait a moment.*read the script.*send your write again/i),
    });
  });

  it("surfaces the clear in-progress message when a concurrent write is already preparing", async () => {
    const service = proposalService(tempProject());
    const [a, b] = await Promise.allSettled([
      executeMcpDocumentWriteWithReceipt({
        service,
        operation: "append",
        execute: async () => {
          await new Promise((resolve) => setTimeout(resolve, 15));
          return { applied: true };
        },
      }),
      executeMcpDocumentWriteWithReceipt({
        service,
        operation: "append",
        execute: async () => ({ applied: true }),
      }),
    ]);
    expect(a.status).toBe("fulfilled");
    expect(b.status).toBe("rejected");
    if (b.status === "rejected") {
      expect(String(b.reason?.message)).toMatch(/in progress right now.*Wait a moment.*read the script.*send your write again.*settles automatically/i);
    }
  });
});
