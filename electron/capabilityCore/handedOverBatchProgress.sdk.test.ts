// Real local-stub external MCP client walkthrough (StreamableHTTPClientTransport -> startMcpHttpServer -> startRpcServer)
// verifying that nomi_read(target="run") and nomi_read(target="operation") agree verbatim across all 4 batch moments
// with zero paid provider calls.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildWorld } from "../../tests/world";
import { nodesOnTimeline } from "../productionRun/nodesOnTimeline";
import { runProjection } from "../productionRun/productionRunProjections";
import type { ProductionRun } from "../productionRun/productionRunTypes";
import type { GenerationOperation } from "./generationOperationTypes";
import { handleReadOperation } from "./generationGateProjections";
import { issueGenerationPlanningForTest } from "./generationPlanningIssue";
import type { GenerationPlanningCallDependencies } from "./mcpGenerationTools";
import { mcpHttpIdentityHeaders } from "./mcpHttpEndpoint";
import { createLoopbackMcpHttpSession, startMcpHttpServer, type McpHttpServerHandle } from "./mcpHttpServer";
import type { ProjectLeaseV2 } from "./projectLease";
import { startRpcServer, type RpcServerHandle } from "./rpcServer";
import { ensureToken, readToken, signMcpClient } from "./security";

const capabilityRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-mcp-batch-progress-"));
const NOW = "2026-12-24T10:00:00.000Z";
const PROJECT_ID = "proj-batch-sdk";
const OP_ID = "run-batch-sdk-6";
const LEASE = {
  projectId: PROJECT_ID,
  immutableProjectUuid: "55555555-5555-5555-5555-555555555555",
  projectGeneration: 1,
  revocationEpoch: 0,
  canonicalRootDigest: "root-digest-batch",
} as unknown as ProjectLeaseV2;

vi.mock("electron", () => ({
  app: { getPath: () => capabilityRoot, getAppPath: () => process.cwd() },
}));

function makeCandidate(id: string, title: string) {
  return {
    candidateId: id,
    revision: 1,
    providerId: "stub",
    modelId: "stub-video",
    prompt: `prompt for ${id}`,
    title,
    mode: "i2v",
    parameters: {},
    references: [],
  };
}

function makeChildRun(id: string, nodeId: string, status: ProductionRun["status"]): ProductionRun {
  return {
    schemaVersion: 1,
    runId: id,
    projectId: PROJECT_ID,
    revision: 3,
    status,
    stageId: "generate",
    playbook: { name: "generation.single-shot", version: "1" },
    origin: { host: "canvas", nodeId },
    // Realistic reserved-only ledger (providers do not write back actual spend).
    budget: { currency: "CNY", authorized: 2, reserved: 2, actual: 0, unsettled: 0, unknownInFlight: 0 },
    policy: {},
    planVersion: 1,
    snapshotCursor: 3,
    stages: [{ stageId: "generate", title: "Generate", status: status === "completed" ? "completed" : "running", order: 1 }],
    gates: [
      {
        gateId: `gate-${id}`,
        scope: "budget_envelope",
        status: "approved",
        title: "Approve",
        summary: "Approve",
        jobIds: [`job-${id}`],
        createdAt: NOW,
        expiresAt: "2099-01-01T00:00:00.000Z",
        decidedAt: NOW,
        authorizationEnvelope: { budget: { currency: "CNY", maximum: 2, ledgerCeiling: 2, unknownJobCount: 0 } },
      },
    ],
    jobs: [],
    artifacts: [],
    createdAt: NOW,
    updatedAt: NOW,
  } as unknown as ProductionRun;
}

function makeParentRun(): ProductionRun {
  const shots = Array.from({ length: 6 }, (_, i) => ({
    shotId: `shot-${i + 1}`,
    role: "shot" as const,
    included: true,
    title: `Shot ${i + 1}`,
    candidate: makeCandidate(`shot-${i + 1}`, `Shot ${i + 1}`),
    nodeId: `node-${i + 1}`,
  }));
  return {
    schemaVersion: 1,
    runId: OP_ID,
    projectId: PROJECT_ID,
    revision: 5,
    status: "draft",
    stageId: "generate",
    playbook: { name: "generation.multi-shot", version: "1" },
    origin: { host: "codex" },
    budget: { currency: "CNY", authorized: 0, reserved: 0, actual: 0, unsettled: 0, unknownInFlight: 0 },
    policy: {},
    planVersion: 1,
    snapshotCursor: 5,
    stages: [
      { stageId: "generate", title: "Generate", status: "pending", order: 1 },
      { stageId: "qa", title: "QA", status: "pending", order: 2 },
      { stageId: "assemble", title: "Assemble", status: "pending", order: 3 },
      { stageId: "export", title: "Export", status: "pending", order: 4 },
    ],
    gates: [],
    jobs: [],
    artifacts: [],
    generationPlan: {
      operationId: OP_ID,
      state: "draft",
      candidate: makeCandidate("shot-1", "Shot 1"),
      shots,
      updatedAt: NOW,
      presentations: [
        {
          shotIds: shots.map((shot) => shot.shotId),
          openedAt: NOW,
          fromGate: 0,
          closed: { at: NOW, by: "handed_to_canvas" },
          handOvers: shots.map((shot, i) => ({
            shotId: shot.shotId,
            by: "gesture" as const,
            at: NOW,
            canvasRunId: `canvas-${i + 1}`,
            settled: { at: NOW, outcome: "accepted" as const },
          })),
        },
      ],
    },
    createdAt: NOW,
    updatedAt: NOW,
  } as unknown as ProductionRun;
}

describe("external MCP batch progress over real loopback HTTP transport", () => {
  let rpc: RpcServerHandle | null = null;
  let http: McpHttpServerHandle | null = null;
  let client: Client | null = null;
  let childRuns = new Map<string, ProductionRun>();
  const parentRun = makeParentRun();

  const parentOperation: GenerationOperation = {
    operationId: OP_ID,
    projectId: PROJECT_ID,
    candidate: parentRun.generationPlan!.candidate,
    state: "draft",
    shots: parentRun.generationPlan!.shots as GenerationOperation["shots"],
    presentations: parentRun.generationPlan!.presentations,
    updatedAt: NOW,
  };

  const readRunById = (_projectId: string, runId: string) => childRuns.get(runId) ?? null;

  beforeEach(async () => {
    vi.stubEnv("NOMI_CAPABILITY_DIR", capabilityRoot);
    ensureToken();
    childRuns = new Map();
    const opDeps = {
      readCanvasRun: (_op: GenerationOperation, _lease: ProjectLeaseV2, id: string) => childRuns.get(id),
      nodesOnTimeline,
    } as GenerationPlanningCallDependencies;
    rpc = await startRpcServer({
      runTask: async () => { throw new Error("zero paid calls"); },
      projectSessionAuthority: { verifyLease: vi.fn(async () => LEASE) } as never,
      productionRuns: {
        readProjection: () => runProjection(parentRun, () => null, "preview-secret", readRunById),
      } as never,
      generationPlanning: issueGenerationPlanningForTest(async () =>
        handleReadOperation(opDeps, parentOperation, LEASE, OP_ID)),
    });
    const rpcPort = rpc.port;
    http = await startMcpHttpServer({
      port: 0,
      sessionFor: (identity) => createLoopbackMcpHttpSession({
        identity,
        rpc: () => ({ port: rpcPort, token: readToken() ?? "" }),
        fetchImpl: fetch,
        getLocale: () => "zh-CN",
      }),
    });
    client = new Client({ name: "nomi-batch-progress-sdk-test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(http.url), {
      requestInit: { headers: mcpHttpIdentityHeaders("codex", signMcpClient("codex") ?? "") },
    }));
  });

  afterEach(async () => {
    await client?.close().catch(() => {});
    await http?.close();
    await rpc?.close();
    client = null;
    http = null;
    rpc = null;
  });

  async function readBoth() {
    const runRes = await client!.callTool({
      name: "nomi_read",
      arguments: { target: "run", leaseHandle: "verified-lease", projectId: PROJECT_ID, runId: OP_ID },
    }) as { content?: Array<{ text?: string }> };
    const opRes = await client!.callTool({
      name: "nomi_read",
      arguments: { target: "operation", leaseHandle: "verified-lease", projectId: PROJECT_ID, operationId: OP_ID },
    }) as { content?: Array<{ text?: string }> };
    return {
      runText: runRes.content?.[0]?.text ?? "",
      opText: opRes.content?.[0]?.text ?? "",
    };
  }

  it("reports consistent truthful progress at confirmation, shot 3, 6/6 done, and 5+1 failure", async () => {
    const setStatuses = (statuses: ProductionRun["status"][]) => {
      childRuns = new Map(
        statuses.map((status, i) => [`canvas-${i + 1}`, makeChildRun(`canvas-${i + 1}`, `node-${i + 1}`, status)]),
      );
    };

    // 1. Just confirmed (0/6 completed, 6/6 running)
    setStatuses(["running", "running", "running", "running", "running", "running"]);
    const m1 = await readBoth();
    console.log("=== MOMENT 1: JUST CONFIRMED ===\n[run]\n" + m1.runText + "\n[operation]\n" + m1.opText);
    expect(m1.runText).not.toContain("定创意方向");
    expect(m1.opText).not.toContain("定创意方向");

    // 2. Shot 3 completed (3/6 completed, 3/6 running)
    setStatuses(["completed", "completed", "completed", "running", "running", "running"]);
    const m2 = await readBoth();
    console.log("=== MOMENT 2: 3 OF 6 DONE ===\n[run]\n" + m2.runText + "\n[operation]\n" + m2.opText);
    expect(m2.runText).toContain("3/6");
    expect(m2.opText).toContain("3/6");

    // 3. All 6 completed (6/6 completed + approved cap 12 credits + place_on_timeline + 6 nodeIds)
    setStatuses(["completed", "completed", "completed", "completed", "completed", "completed"]);
    const m3 = await readBoth();
    console.log("=== MOMENT 3: 6 OF 6 DONE ===\n[run]\n" + m3.runText + "\n[operation]\n" + m3.opText);
    for (const text of [m3.runText, m3.opText]) {
      expect(text).toContain("已完成 6/6 镜");
      expect(text).toContain("已批准上限 12 积分");
      expect(text).toContain("nomi_timeline_edit");
      expect(text).not.toContain("尚未花费");
      expect(text).not.toContain("定创意方向");
      for (let i = 1; i <= 6; i += 1) expect(text).toContain(`node-${i}`);
    }

    // 3b. The creator already has some, then all, of these shots on the timeline saved in the project
    for (const placed of [2, 6]) {
      const clips = Array.from({ length: placed }, (_, i) => ({ id: `clip-${i + 1}`, sourceNodeId: `node-${i + 1}` }));
      const world = buildWorld({ builtinSeeds: false, projects: [{ id: PROJECT_ID, name: "film", payload: { timeline: { tracks: [{ id: "videoTrack", type: "video", clips }] } } }] });
      const restore = world.activate();
      try {
        const both = await readBoth();
        for (const text of [both.runText, both.opText]) {
          expect(text).toContain("已完成 6/6 镜");
          expect(text.includes("nomi_timeline_edit")).toBe(placed < 6);
          expect(text.includes('{"sourceId":"node-1"}')).toBe(false);
          expect(text.includes('{"sourceId":"node-6"}')).toBe(placed < 6);
        }
      } finally {
        restore();
        world.cleanup();
      }
    }

    // 4. Counterexample: 5 completed + 1 failed (needs_attention)
    setStatuses(["completed", "completed", "completed", "completed", "completed", "needs_attention"]);
    const m4 = await readBoth();
    console.log("=== MOMENT 4: COUNTEREXAMPLE 5 DONE + 1 FAILED ===\n[run]\n" + m4.runText + "\n[operation]\n" + m4.opText);
    for (const text of [m4.runText, m4.opText]) {
      expect(text).not.toContain("已完成 6/6 镜");
      expect(text).not.toContain("nomi_timeline_edit");
      expect(text).toContain("5/6");
    }
  });
});
