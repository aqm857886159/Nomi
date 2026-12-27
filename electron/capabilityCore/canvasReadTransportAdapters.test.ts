import { describe, expect, it } from "vitest";

import { CANVAS_READ_CAPABILITY } from "../shared/agentCapabilities/canvasRead";
import { createMainCapabilityExecutorRegistry } from "./capabilityExecutorRegistry";
import {
  createInternalCanvasReadTransportAdapter,
  createPiCanvasReadTransportAdapter,
} from "./canvasReadTransportAdapters";
import { createCanvasReadSurfaceRegistry, createSurfaceOwnerAuthority } from "./canvasReadSurfaceRegistry";
import { createInternalCanvasReadVerifiedInvocationFactory } from "./verifiedCapabilityInvocation";
import { openAndCommit } from "./canvasReadSurfaceTestSupport";

const IDENTITY = {
  projectId: "project-a",
  immutableProjectUuid: "00000000-0000-4000-8000-000000000001",
  projectGeneration: 1,
  canonicalRootPath: "/real/project-a",
  canonicalRootDigest: "root-a",
};

const SOURCE = {
  nodes: [
    {
      id: "node-a",
      kind: "image",
      title: "A",
      prompt: "draw A",
      status: "success",
      position: { x: 1, y: 2 },
      result: { id: "result-a", url: "https://provider.invalid/private.png" },
    },
  ],
  edges: [],
  groups: [],
  selectedNodeIds: ["node-a"],
};

async function piHarness() {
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
  let id = 0;
  const registry = createCanvasReadSurfaceRegistry({
    ownerAuthority,
    resolveProjectIdentity: async () => ({ ...IDENTITY }),
    randomId: () => `id-${++id}`,
  });
  const suspension = registry.suspend(owner, { surfaceInstanceId: "surface-1" });
  const binding = await openAndCommit(registry, owner, { projectId: IDENTITY.projectId, suspension });
  const session = registry.openProjectSession(owner, binding.binding);
  const executor = createMainCapabilityExecutorRegistry({
    resolveCanvasReadPort: async () => ({ read: async () => structuredClone(SOURCE) }),
  });
  return { registry, owner, session, executor };
}

describe("canvas.read transport adapters", () => {
  it("routes only the Pi canvas alias through the exact invocation and canonical result", async () => {
    const test = await piHarness();
    const adapter = createPiCanvasReadTransportAdapter({
      registry: test.registry,
      session: test.session,
      requestId: "request-1",
      executor: test.executor,
    });

    await expect(
      adapter.tryExecute(
        {
          toolCallId: "tool-1",
          toolName: CANVAS_READ_CAPABILITY.aliases.pi,
          args: {},
        },
        new AbortController().signal,
      ),
    ).resolves.toEqual({
      ok: true,
      result: {
        nodes: [
          {
            id: "node-a",
            kind: "image",
            title: "A",
            prompt: "draw A",
            status: "success",
            position: { x: 1, y: 2 },
            hasResult: true,
            currentResultId: "result-a",
            resultIds: ["result-a"],
          },
        ],
        edges: [],
        groups: [],
        selectedNodeIds: ["node-a"],
      },
      silent: true,
    });
    await expect(
      adapter.tryExecute(
        {
          toolCallId: "tool-2",
          toolName: "set_node_prompt",
          args: {},
        },
        new AbortController().signal,
      ),
    ).resolves.toBeNull();
  });

  it("rejects a suspended project without raw causes or disk fallback", async () => {
    const test = await piHarness();
    const adapter = createPiCanvasReadTransportAdapter({
      registry: test.registry,
      session: test.session,
      requestId: "request-1",
      executor: test.executor,
    });
    test.registry.suspend(test.owner, { surfaceInstanceId: "surface-1" });

    await expect(
      adapter.tryExecute(
        {
          toolCallId: "tool-1",
          toolName: CANVAS_READ_CAPABILITY.aliases.pi,
          args: {},
        },
        new AbortController().signal,
      ),
    ).resolves.toEqual({
      ok: false,
      code: "surface_port_suspended",
      message: "surface_port_suspended",
    });
  });

  it("keeps the internal adapter thin over bearer mint and the same executor", async () => {
    const factory = createInternalCanvasReadVerifiedInvocationFactory({
      verifyBearer: (bearer) => bearer === "secret",
      resolveProjectIdentity: async () => ({ ...IDENTITY }),
      randomId: () => "operation-1",
    });
    const executor = createMainCapabilityExecutorRegistry({
      resolveCanvasReadPort: async () => ({ read: async () => structuredClone(SOURCE) }),
    });
    const adapter = createInternalCanvasReadTransportAdapter({ factory, executor });

    await expect(
      adapter.execute({
        bearer: "secret",
        requestBody: { projectId: IDENTITY.projectId },
      }),
    ).resolves.toMatchObject({ nodes: [{ id: "node-a" }] });
    await expect(
      adapter.execute({
        bearer: "wrong",
        requestBody: { projectId: IDENTITY.projectId },
      }),
    ).rejects.toMatchObject({ code: "capability_authority_invalid" });
  });
});
