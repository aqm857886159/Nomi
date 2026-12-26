import { SurfacePortError } from "./canvasReadSurfaceRegistry";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { logWarn } from "../logging/logger";
import { MODEL_TOOL_READ_TIMEOUT_MS_VALUE } from "../shared/agentCapabilities/verbDeclaration";
import { projectCanvasRead } from "../shared/agentCapabilities/canvasRead";
import { DOCUMENT_READ_CAPABILITY } from "../shared/agentCapabilities/documentRead";
import type { WorkspaceProjectIdentity } from "../workspace/workspaceProjectIdentity";
import { createMcpConnectionContext } from "./mcpConnectionContext";
import { createProjectSessionRuntime, createVerifiedProjectSessionBinding } from "./projectSessionRuntime";
import { CAPABILITY_DIR_ENV, ensureToken, signMcpClient } from "./security";
import {
  CapabilityExecutionError,
  createMainCapabilityExecutorRegistry,
  type CanvasReadPort,
} from "./capabilityExecutorRegistry";
import { createMcpCanvasReadVerifiedInvocationFactory } from "./verifiedCapabilityInvocation";
import { CANVAS_READ_INVOCATION_POLICY_REVISION, mintCapabilityInvocation, projectBinding } from "./verifiedCapabilityInvocationRuntime";

vi.mock("../logging/logger", () => ({ logWarn: vi.fn() }));

const tempDirs: string[] = [];
const previousCapabilityDir = process.env[CAPABILITY_DIR_ENV];

const BASE_IDENTITY: WorkspaceProjectIdentity = Object.freeze({
  projectId: "project-executor",
  immutableProjectUuid: "00000000-0000-4000-8000-000000000041",
  projectGeneration: 4,
  canonicalRootPath: "/real/project-executor",
  canonicalRootDigest: "root-executor",
});

const RAW_CANVAS = Object.freeze({
  nodes: [
    {
      id: "node-a",
      kind: "image",
      title: "A",
      prompt: "draw A",
      status: "success",
      position: { x: 1, y: 2 },
      result: { id: "result-a", url: "https://provider.invalid/private.png", raw: { task: "secret" } },
    },
  ],
  edges: [],
  groups: [],
  selectedNodeIds: ["node-a"],
});

function expectExecutionError(code: CapabilityExecutionError["code"]) {
  return expect.objectContaining({ code, name: "CapabilityExecutionError", message: code });
}

/** 读选中的那段稿子：已经核过身份的一次调用。 */
function selectionReadInvocation() {
  const { canonicalRootDigest } = BASE_IDENTITY;
  const evidence = {
    binding: projectBinding(BASE_IDENTITY), canonicalRootDigest, authorityRef: "fixture",
    caller: { kind: "internal" as const, principal: "fixture", operationId: "document-operation" },
  };
  return mintCapabilityInvocation({
    capability: DOCUMENT_READ_CAPABILITY, policyRevision: CANVAS_READ_INVOCATION_POLICY_REVISION,
    semanticInput: { scope: "selection" as const }, target: { kind: "document" as const, documentId: "document-1" },
    evidence, revalidate: async () => evidence,
    executionTarget: { kind: "project", binding: evidence.binding, canonicalRootDigest },
  });
}

function makeHarness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-capability-executor-"));
  tempDirs.push(dir);
  vi.stubEnv(CAPABILITY_DIR_ENV, path.join(dir, "capability"));
  ensureToken();
  const proof = signMcpClient("codex")!;
  const connection = createMcpConnectionContext({
    client: "codex",
    proof,
    randomSecret: () => "E".repeat(43),
  });
  let identity = BASE_IDENTITY;
  const committedSelection = Object.freeze({
    projectId: identity.projectId,
    immutableProjectUuid: identity.immutableProjectUuid,
    projectGeneration: identity.projectGeneration,
    canonicalRootDigest: identity.canonicalRootDigest,
  });
  const ensureProjectIdentity = vi.fn(async () => ({ ...identity }));
  const runtime = createProjectSessionRuntime({
    leaseFilePath: path.join(dir, "project-leases-v2"),
    leaseMacKey: "executor-lease-key",
    leaseStoreMacKey: "executor-store-key",
    getOpenProjectSelection: () => committedSelection,
    resolveProjectRoot: (projectId) => (projectId === identity.projectId ? identity.canonicalRootPath : null),
    ensureProjectIdentity,
    readProject: (projectId) =>
      projectId === identity.projectId
        ? {
            id: identity.projectId,
            name: "Executor project",
            version: 2,
            createdAt: 1,
            updatedAt: 1,
            savedAt: 1,
            revision: 0,
            immutableProjectUuid: identity.immutableProjectUuid,
            projectGeneration: identity.projectGeneration,
            payload: {},
          }
        : null,
    isServerAllowlisted: () => false,
  });
  const factory = createMcpCanvasReadVerifiedInvocationFactory({
    projectSession: createVerifiedProjectSessionBinding(runtime, connection),
  });
  return {
    ensureProjectIdentity,
    replaceIdentity(patch: Partial<WorkspaceProjectIdentity>) {
      identity = Object.freeze({ ...identity, ...patch });
    },
    async mint() {
      const opened = await runtime.authority.open({ bootstrap: { mode: "current_project" } }, connection);
      return factory.mint({ requestBody: { leaseHandle: opened.leaseHandle, projectId: opened.projectId } });
    },
  };
}

afterEach(() => {
  if (previousCapabilityDir === undefined) vi.stubEnv(CAPABILITY_DIR_ENV, undefined);
  else vi.stubEnv(CAPABILITY_DIR_ENV, previousCapabilityDir);
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("main-only CapabilityExecutorRegistry", () => {
  it("dispatches document.read through its scoped document port and returns a safe result", async () => {
    const invocation = selectionReadInvocation();
    const read = vi.fn(async ({ scope }: { scope: "full" | "selection" }) => ({
      text: scope === "selection" ? "selected" : "full",
      path: "/private/editor-state",
    }));
    const registry = createMainCapabilityExecutorRegistry({
      resolveCanvasReadPort: async () => ({ read: async () => ({}) }),
      resolveDocumentReadPort: async () => ({ read }),
    });

    await expect(registry.execute(invocation)).resolves.toEqual({ text: "selected" });
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ scope: "selection", signal: expect.any(AbortSignal) }));
  });

  it("rejects a structural invocation before resolving any environment port", async () => {
    const resolveCanvasReadPort = vi.fn();
    const registry = createMainCapabilityExecutorRegistry({ resolveCanvasReadPort });

    await expect(
      registry.execute({
        invocationId: "forged",
        capability: { id: "canvas.read", version: 1 },
        binding: BASE_IDENTITY,
        target: { kind: "project" },
        preconditions: {},
        input: {},
        caller: { kind: "internal", principal: "request-picked" },
        authorityRef: "request-picked",
        policyRevision: 1,
        inputHash: "request-picked",
        actionHash: "request-picked",
      } as never),
    ).rejects.toMatchObject({ code: "capability_invocation_unverified" });
    expect(resolveCanvasReadPort).not.toHaveBeenCalled();
  });

  it("runs canonical canvas.read through a read-only port and strips provider/private fields", async () => {
    const harness = makeHarness();
    const invocation = await harness.mint();
    const port: CanvasReadPort = Object.freeze({
      read: vi.fn(async () => structuredClone(RAW_CANVAS)),
    });
    const resolveCanvasReadPort = vi.fn(async () => port);
    const registry = createMainCapabilityExecutorRegistry({ resolveCanvasReadPort });

    const result = await registry.execute(invocation);

    expect(result).toEqual(projectCanvasRead(RAW_CANVAS));
    expect(JSON.stringify(result)).not.toContain("provider.invalid");
    expect(JSON.stringify(result)).not.toContain("secret");
    expect(resolveCanvasReadPort).toHaveBeenCalledWith(invocation);
    expect(port.read).toHaveBeenCalledTimes(1);
    expect(harness.ensureProjectIdentity.mock.calls.length).toBeGreaterThanOrEqual(4);
  });

  it("revalidates after the async port reply and refuses to project a replaced project", async () => {
    const harness = makeHarness();
    const invocation = await harness.mint();
    const registry = createMainCapabilityExecutorRegistry({
      resolveCanvasReadPort: async () => ({
        async read() {
          harness.replaceIdentity({
            immutableProjectUuid: "00000000-0000-4000-8000-000000000099",
          });
          return structuredClone(RAW_CANVAS);
        },
      }),
    });

    await expect(registry.execute(invocation)).rejects.toMatchObject({ code: "project_binding_stale" });
  });

  it("maps timeout, cancellation, and unknown port failures to stable codes without raw causes", async () => {
    const harness = makeHarness();
    const invocation = await harness.mint();
    const timeoutRegistry = createMainCapabilityExecutorRegistry({
      timeoutMs: 1,
      resolveCanvasReadPort: async () => ({ read: () => new Promise(() => undefined) }),
    });
    await expect(timeoutRegistry.execute(invocation)).rejects.toEqual(expectExecutionError("capability_timeout"));

    const abortAwareTimeoutRegistry = createMainCapabilityExecutorRegistry({
      timeoutMs: 1,
      resolveCanvasReadPort: async () => ({
        read: ({ signal }) => new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('/private/late-renderer')), { once: true });
        }),
      }),
    });
    await expect(abortAwareTimeoutRegistry.execute(invocation)).rejects.toEqual(
      expectExecutionError("capability_timeout"),
    );

    const controller = new AbortController();
    controller.abort(new Error("private cancellation reason"));
    const cancelledRegistry = createMainCapabilityExecutorRegistry({
      resolveCanvasReadPort: async () => ({ read: async () => RAW_CANVAS }),
    });
    await expect(cancelledRegistry.execute(invocation, { signal: controller.signal })).rejects.toEqual(
      expectExecutionError("capability_cancelled"),
    );

    const failingRegistry = createMainCapabilityExecutorRegistry({
      resolveCanvasReadPort: async () => ({
        read: async () => {
          throw new Error("/private/workspace/provider-token");
        },
      }),
    });
    await expect(failingRegistry.execute(invocation)).rejects.toEqual(
      expectExecutionError("capability_execution_failed"),
    );
  });

  it("does not expose write or paid capability methods through CanvasReadPort", () => {
    const readPort: CanvasReadPort = {
      read: async () => RAW_CANVAS,
      // @ts-expect-error CanvasReadPort is deliberately effect-constrained.
      write: async () => undefined,
    };
    expect(readPort.read).toBeTypeOf("function");
  });
});

it('retains the sanitized failure reason from the verified renderer reply', async () => {
  const harness = makeHarness();
  const invocation = await harness.mint();
  const registry = createMainCapabilityExecutorRegistry({
    resolveCanvasReadPort: async () => ({
      read: async () => { throw new SurfacePortError({ code: 'capability_execution_failed', reason: 'no-disk-space' }); },
    }),
  });
  await expect(registry.execute(invocation)).rejects.toMatchObject({
    code: 'capability_execution_failed', reason: 'no-disk-space',
  });
});

it("logs a timed-out operation with the declared budget and elapsed time", async () => {
  const invocation = selectionReadInvocation();
  const read = vi.fn(({ signal }: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(new Error("private renderer failure")), { once: true });
  }));
  const registry = createMainCapabilityExecutorRegistry({
    resolveCanvasReadPort: () => ({ read: async () => RAW_CANVAS }),
    resolveDocumentReadPort: () => ({ read }),
  });
  vi.useFakeTimers();
  try {
    const result = registry.execute(invocation).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(MODEL_TOOL_READ_TIMEOUT_MS_VALUE);
    await expect(result).resolves.toEqual(expectExecutionError("capability_timeout"));
    expect(read).toHaveBeenCalledOnce();
    expect(logWarn).toHaveBeenCalledWith("capability", "capability_timeout", {
      toolName: "document.read", subOperation: "selection",
      elapsedMs: MODEL_TOOL_READ_TIMEOUT_MS_VALUE, timeoutMs: MODEL_TOOL_READ_TIMEOUT_MS_VALUE,
    });
  } finally {
    vi.useRealTimers();
  }
});
