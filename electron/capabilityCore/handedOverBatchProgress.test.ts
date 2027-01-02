import { describe, expect, it } from "vitest";
import { desktopT } from "../desktopStrings";
import { safeRunProjection } from "../productionRun/productionRunProjections";
import type { ProductionRun } from "../productionRun/productionRunTypes";
import { dispatchSemanticGeneration } from "./generationDispatcher";
import { handleReadOperation } from "./generationGateProjections";
import { issueGenerationPlanningForTest } from "./generationPlanningIssue";
import type { GenerationOperation } from "./generationOperationTypes";
import type { GenerationPlanningCallDependencies } from "./mcpGenerationTools";
import { operationOutcome } from "./mcpOperationResult";
import { MCP_TOOL_RESOLVER } from "./mcpToolCatalog";
import { buildToolOutcome } from "./mcpToolResults";
import type { ProjectLeaseV2 } from "./projectLease";

const NOW = "2026-12-24T10:00:00.000Z";
const PROJECT_ID = "proj-batch";
const OP_ID = "run-batch-6";

function makeCandidate(id: string, title: string) {
  return {
    candidateId: id,
    revision: 1,
    providerId: "apimart",
    modelId: "seedance-2",
    prompt: `prompt for ${id}`,
    title,
    mode: "i2v",
    parameters: {},
    references: [],
  };
}

function makeChildCanvasRun(
  canvasRunId: string,
  nodeId: string,
  status: ProductionRun["status"],
  budget: Partial<ProductionRun["budget"]> = {},
  unknownJobCount = 0,
): ProductionRun {
  return {
    schemaVersion: 1,
    runId: canvasRunId,
    projectId: PROJECT_ID,
    revision: 3,
    status,
    stageId: "generate",
    playbook: { name: "generation.single-shot", version: "1" },
    origin: { host: "canvas", nodeId },
    budget: { currency: "CNY", authorized: 2, reserved: status === "completed" ? 0 : 2, actual: status === "completed" ? 2 : 0, unsettled: 0, unknownInFlight: 0, ...budget },
    policy: {},
    planVersion: 1,
    snapshotCursor: 3,
    stages: [{ stageId: "generate", title: "Generate", status: status === "completed" ? "completed" : "running", order: 1 }],
    gates: [
      {
        gateId: `gate-${canvasRunId}`,
        scope: "budget_envelope",
        status: "approved",
        title: "Approve",
        summary: "Approve",
        jobIds: [`job-${canvasRunId}`],
        createdAt: NOW,
        expiresAt: "2099-01-01T00:00:00.000Z",
        decidedAt: NOW,
        authorizationEnvelope: {
          budget: { currency: "CNY", maximum: 2, ledgerCeiling: 2, unknownJobCount },
        },
      },
    ],
    jobs: [],
    artifacts: [],
    createdAt: NOW,
    updatedAt: NOW,
  } as unknown as ProductionRun;
}

function makeSixShotParentRun(opts: {
  presentations?: NonNullable<ProductionRun["generationPlan"]>["presentations"];
  withNodeIds?: boolean;
} = {}): ProductionRun {
  const shots = Array.from({ length: 6 }, (_, index) => {
    const shotId = `shot-${index + 1}`;
    const nodeId = `node-${index + 1}`;
    return {
      shotId,
      role: "shot" as const,
      included: true,
      title: `Shot ${index + 1}`,
      candidate: makeCandidate(shotId, `Shot ${index + 1}`),
      ...(opts.withNodeIds === false ? {} : { nodeId }),
    };
  });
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
      ...(opts.presentations ? { presentations: opts.presentations } : {}),
    },
    createdAt: NOW,
    updatedAt: NOW,
  } as unknown as ProductionRun;
}

function makeSixShotOperation(parentRun: ProductionRun): GenerationOperation {
  const plan = parentRun.generationPlan!;
  return {
    operationId: OP_ID,
    projectId: PROJECT_ID,
    candidate: plan.candidate,
    state: "draft",
    shots: plan.shots as GenerationOperation["shots"],
    presentations: plan.presentations,
    updatedAt: NOW,
  };
}

describe("single-owner handed-over batch progress", () => {
  const lease = {
    projectId: PROJECT_ID,
    immutableProjectUuid: "uuid-batch",
    projectGeneration: 1,
    revocationEpoch: 0,
  } as unknown as ProjectLeaseV2;

  it.each(["zh-CN", "en"] as const)(
    "6/6 completed shots: BOTH run and operation report completed shots, spend, and place_on_timeline (%s)",
    (locale) => {
      const childIds = Array.from({ length: 6 }, (_, i) => `canvas-${i + 1}`);
      const nodeIds = Array.from({ length: 6 }, (_, i) => `node-${i + 1}`);
      const childRuns = new Map(
        childIds.map((id, i) => [id, makeChildCanvasRun(id, nodeIds[i]!, "completed", { authorized: 2, reserved: 0, actual: 1.5 })]),
      );
      const parentRun = makeSixShotParentRun({
        presentations: [
          {
            shotIds: Array.from({ length: 6 }, (_, i) => `shot-${i + 1}`),
            openedAt: NOW,
            fromGate: 0,
            closed: { at: NOW, by: "handed_to_canvas" },
            handOvers: childIds.map((canvasRunId, i) => ({
              shotId: `shot-${i + 1}`,
              by: "gesture" as const,
              at: NOW,
              canvasRunId,
              settled: { at: NOW, outcome: "accepted" as const },
            })),
          },
        ],
      });
      const readCanvasRun = (id: string) => childRuns.get(id);

      // Reader 1: nomi_read(target="run")
      const runProj = safeRunProjection(parentRun, readCanvasRun);
      expect(runProj.status).toBe("completed");
      expect(runProj.budget).toEqual({ currency: "CNY", authorized: 12, actual: 9 });
      expect(runProj.stages.find((stage) => stage.stageId === "generate")?.status).toBe("completed");
      const runOut = buildToolOutcome("nomi_read", { target: "run", projectId: PROJECT_ID, runId: OP_ID }, runProj, locale);
      expect(runOut.text).not.toContain("尚未花费");
      expect(runOut.text).not.toContain("nothing spent yet");
      expect(runOut.text).not.toContain("定创意方向");
      expect(runOut.text).not.toContain("creative direction");
      expect(runOut.text).toContain("nomi_timeline_edit");
      expect(runOut.text).toContain("9");
      for (const nodeId of nodeIds) expect(runOut.text).toContain(nodeId);
      expect(runOut.outcome).toMatchObject({
        status: "completed",
        readyNodeIds: nodeIds,
        nextActions: ["place_on_timeline"],
      });

      // Reader 2: nomi_read(target="operation")
      const opDeps = {
        readCanvasRun: (_op: GenerationOperation, _lease: ProjectLeaseV2, id: string) => childRuns.get(id),
      } as GenerationPlanningCallDependencies;
      const opRead = handleReadOperation(opDeps, makeSixShotOperation(parentRun), lease, OP_ID) as Record<string, unknown>;
      expect(opRead).toMatchObject({
        executionState: "succeeded",
        nextAction: "place_on_timeline",
        readyNodeIds: nodeIds,
        budget: { currency: "CNY", authorized: 12, actual: 9 },
      });
      const opOut = operationOutcome("nomi_read", { target: "operation", projectId: PROJECT_ID, operationId: OP_ID }, opRead, locale);
      expect(opOut.text).not.toContain("尚未花费");
      expect(opOut.text).not.toContain("nothing spent yet");
      expect(opOut.text).not.toContain("定创意方向");
      expect(opOut.text).toContain("nomi_timeline_edit");
      expect(opOut.text).toContain("9");
      for (const nodeId of nodeIds) expect(opOut.text).toContain(nodeId);
      expect(opOut.outcome).toMatchObject({ nextActions: ["place_on_timeline"] });
      // 提示里那段照抄就能用：写在它说的那一格里，过得了工具自己的入参校验；按镜头顺序，每镜一项。
      for (const text of [runOut.text, opOut.text]) {
        const [, field, operations] = /nomi_timeline_edit.*?[（(]([\w.]+)=(\[.*?\])[）)]/.exec(text ?? "")!;
        const args: Record<string, unknown> = { operation: "apply", leaseHandle: "lease-1", plan: { planId: "p-1", baseRevision: "r-1", summary: "s" } };
        const path = field!.split(".");
        const last = path.pop()!;
        Object.assign(path.reduce((at, key) => at[key] as Record<string, unknown>, args), { [last]: JSON.parse(operations!) });
        const built = MCP_TOOL_RESOLVER.resolve("nomi_timeline_edit")!.build(args) as { plan: { operations: unknown } };
        expect(built.plan.operations).toEqual([{ kind: "place", items: nodeIds.map((sourceId) => ({ sourceId })) }]);
      }
    },
  );

  it.each([
    ["none", [], ["node-1", "node-2", "node-3"]],
    ["some", ["node-2", "node-elsewhere"], ["node-1", "node-3"]],
    ["all", ["node-3", "node-1", "node-2"], []],
  ])("only asks to arrange the shots that are not on the timeline yet: %s placed", (_name, onTimeline, left) => {
    const ids = [1, 2, 3];
    const parentRun = makeSixShotParentRun({
      presentations: [{
        shotIds: ids.map((i) => `shot-${i}`), openedAt: NOW, fromGate: 0,
        closed: { at: NOW, by: "handed_to_canvas" },
        handOvers: ids.map((i) => ({ shotId: `shot-${i}`, by: "gesture", at: NOW, canvasRunId: `canvas-${i}`, settled: { at: NOW, outcome: "accepted" } })),
      }],
    });
    parentRun.generationPlan!.shots!.splice(3);
    const child = (id: string) => makeChildCanvasRun(id, id.replace("canvas", "node"), "completed");
    const nodesOnTimeline = (projectId: string) => new Set(projectId === PROJECT_ID ? onTimeline : []);
    const deps: Partial<GenerationPlanningCallDependencies> = { readCanvasRun: (_op, _lease, id) => child(id), nodesOnTimeline };
    const run = safeRunProjection(parentRun, child, nodesOnTimeline);
    const operation = handleReadOperation(deps as GenerationPlanningCallDependencies, makeSixShotOperation(parentRun), lease, OP_ID) as Record<string, unknown>;
    // 已经在片子里的点名：片子放的还是原来那条，重拍的要他点头才换。
    const placed = parentRun.generationPlan!.shots!.filter((shot) => !left.includes(shot.nodeId!)).map((shot) => shot.title ?? shot.shotId);
    expect((operation.batchProgress as { inCutShots?: { title?: string; shotId: string }[] }).inCutShots?.map((shot) => shot.title ?? shot.shotId) ?? []).toEqual(placed);
    for (const locale of ["zh-CN", "en"] as const) {
      const runOut = buildToolOutcome("nomi_read", { target: "run", projectId: PROJECT_ID, runId: OP_ID }, run, locale);
      const opOut = operationOutcome("nomi_read", { target: "operation", projectId: PROJECT_ID, operationId: OP_ID }, operation, locale);
      for (const { text, outcome } of [runOut, opOut]) {
        const asked = /nomi_timeline_edit.*?=(\[.*?\])[）)]/.exec(text ?? "");
        expect(asked ? JSON.parse(asked[1]!)[0].items.map((item: { sourceId: string }) => item.sourceId) : []).toEqual(left);
        expect(outcome).toMatchObject({ nextActions: [left.length > 0 ? "place_on_timeline" : "view_output"] });
        const said = desktopT("batch.inCut", { shots: placed.join(desktopT("common.listSeparator", {}, locale)) }, locale);
        if (placed.length) expect(text).toContain(said);
        else expect(text).not.toContain(desktopT("batch.inCut", { shots: "" }, locale).split("：")[0]!.split(":")[0]!);
        // Placed or not, all three are still reported as done.
        for (const i of ids) expect(text).toContain(`node-${i}`);
      }
    }
  });

  it.each(["missing", "mixed currencies"] as const)("reports unknown batch totals for %s child budgets", (scenario) => {
    const parentRun = makeSixShotParentRun({
      presentations: [{
        shotIds: ["shot-1", "shot-2"], openedAt: NOW, fromGate: 0,
        closed: { at: NOW, by: "handed_to_canvas" },
        handOvers: ["canvas-1", "canvas-2"].map((canvasRunId, index) => ({
          shotId: `shot-${index + 1}`, by: "gesture", at: NOW, canvasRunId,
          settled: { at: NOW, outcome: "accepted" },
        })),
      }],
    });
    const readCanvasRun = (id: string) => id === "canvas-1"
      ? makeChildCanvasRun(id, "node-1", "completed")
      : scenario === "missing" ? undefined : makeChildCanvasRun(id, "node-2", "completed", { currency: "USD" });
    const budget = { authorized: null, actual: null };
    expect(safeRunProjection(parentRun, readCanvasRun).budget).toMatchObject(budget);
    const deps = { readCanvasRun: (_op: GenerationOperation, _lease: ProjectLeaseV2, id: string) => readCanvasRun(id) } as GenerationPlanningCallDependencies;
    expect(handleReadOperation(deps, makeSixShotOperation(parentRun), lease, OP_ID)).toMatchObject({ budget });
  });

  it("pending actual spend (reserved > 0) reports approved cap honestly without saying 未花费 or 0", () => {
    const childRuns = new Map([
      ["canvas-1", makeChildCanvasRun("canvas-1", "node-1", "completed", { authorized: 3.5, reserved: 3.5, actual: 0 })],
    ]);
    const parentRun = makeSixShotParentRun({
      presentations: [
        {
          shotIds: ["shot-1"],
          openedAt: NOW,
          fromGate: 0,
          closed: { at: NOW, by: "handed_to_canvas" },
          handOvers: [{ shotId: "shot-1", by: "gesture", at: NOW, canvasRunId: "canvas-1", settled: { at: NOW, outcome: "accepted" } }],
        },
      ],
    });
    const runProj = safeRunProjection(parentRun, (id) => childRuns.get(id));
    expect(runProj.budget).toEqual({ currency: "CNY", authorized: 3.5, actual: null });
    const zh = buildToolOutcome("nomi_read", { target: "run", projectId: PROJECT_ID, runId: OP_ID }, runProj, "zh-CN");
    expect(zh.text).toContain("已批准上限 3.5 积分");
    expect(zh.text).not.toContain("尚未花费");
    expect(zh.text).not.toContain("定创意方向");
  });

  it("5 completed + 1 still running: NEITHER reader says ready to arrange", () => {
    const childIds = Array.from({ length: 6 }, (_, i) => `canvas-${i + 1}`);
    const childRuns = new Map(
      childIds.map((id, i) => [id, makeChildCanvasRun(id, `node-${i + 1}`, i < 5 ? "completed" : "running")]),
    );
    const parentRun = makeSixShotParentRun({
      presentations: [
        {
          shotIds: Array.from({ length: 6 }, (_, i) => `shot-${i + 1}`),
          openedAt: NOW,
          fromGate: 0,
          closed: { at: NOW, by: "handed_to_canvas" },
          handOvers: childIds.map((canvasRunId, i) => ({
            shotId: `shot-${i + 1}`,
            by: "gesture" as const,
            at: NOW,
            canvasRunId,
            settled: { at: NOW, outcome: "accepted" as const },
          })),
        },
      ],
    });
    const runProj = safeRunProjection(parentRun, (id) => childRuns.get(id));
    expect(runProj.status).toBe("running");
    const runOut = buildToolOutcome("nomi_read", { target: "run", projectId: PROJECT_ID, runId: OP_ID }, runProj, "zh-CN");
    expect(runOut.text).not.toContain("nomi_timeline_edit");
    expect(runOut.outcome).toMatchObject({ status: "running", nextActions: ["observe"] });

    const opDeps = {
      readCanvasRun: (_op: GenerationOperation, _lease: ProjectLeaseV2, id: string) => childRuns.get(id),
    } as GenerationPlanningCallDependencies;
    const opRead = handleReadOperation(opDeps, makeSixShotOperation(parentRun), lease, OP_ID) as Record<string, unknown>;
    expect(opRead).toMatchObject({ executionState: "submitted", nextAction: "observe" });
    const opOut = operationOutcome("nomi_read", { target: "operation", projectId: PROJECT_ID, operationId: OP_ID }, opRead, "zh-CN");
    expect(opOut.text).not.toContain("nomi_timeline_edit");
    expect(opOut.outcome).toMatchObject({ nextActions: ["observe"] });
  });

  it("5 completed + 1 unsubmitted: NEITHER reader says ready to arrange", () => {
    const childRuns = new Map(
      Array.from({ length: 5 }, (_, i) => [`canvas-${i + 1}`, makeChildCanvasRun(`canvas-${i + 1}`, `node-${i + 1}`, "completed")]),
    );
    const parentRun = makeSixShotParentRun({
      presentations: [
        {
          shotIds: Array.from({ length: 6 }, (_, i) => `shot-${i + 1}`),
          openedAt: NOW,
          fromGate: 0,
          closed: { at: NOW, by: "handed_to_canvas" },
          handOvers: Array.from({ length: 5 }, (_, i) => ({
            shotId: `shot-${i + 1}`,
            by: "gesture" as const,
            at: NOW,
            canvasRunId: `canvas-${i + 1}`,
            settled: { at: NOW, outcome: "accepted" as const },
          })),
        },
      ],
    });
    const runProj = safeRunProjection(parentRun, (id) => childRuns.get(id));
    const runOut = buildToolOutcome("nomi_read", { target: "run", projectId: PROJECT_ID, runId: OP_ID }, runProj, "en");
    expect(runOut.text).not.toContain("nomi_timeline_edit");
    expect(runOut.outcome).toMatchObject({ status: "partial", nextActions: ["present"] });
  });

  it("dispatchSemanticGeneration preserves place_on_timeline instead of overwriting with view_output", async () => {
    const childIds = Array.from({ length: 6 }, (_, i) => `canvas-${i + 1}`);
    const nodeIds = Array.from({ length: 6 }, (_, i) => `node-${i + 1}`);
    const childRuns = new Map(
      childIds.map((id, i) => [id, makeChildCanvasRun(id, nodeIds[i]!, "completed", { authorized: 2, reserved: 0, actual: 2 })]),
    );
    const parentRun = makeSixShotParentRun({
      presentations: [
        {
          shotIds: Array.from({ length: 6 }, (_, i) => `shot-${i + 1}`),
          openedAt: NOW,
          fromGate: 0,
          closed: { at: NOW, by: "handed_to_canvas" },
          handOvers: childIds.map((canvasRunId, i) => ({
            shotId: `shot-${i + 1}`,
            by: "gesture" as const,
            at: NOW,
            canvasRunId,
            settled: { at: NOW, outcome: "accepted" as const },
          })),
        },
      ],
    });
    const proj = safeRunProjection(parentRun, (id) => childRuns.get(id));
    const merged = await dispatchSemanticGeneration(
      "nomi_operation_read",
      { projectId: PROJECT_ID, leaseHandle: "lease", operationId: OP_ID },
      {
        projectSession: {
          connection: { id: "conn" },
          authority: { verifyLease: async () => lease },
        },
        productionRuns: {
          readProjection: () => ({ ...proj, artifacts: [], openInNomi: `nomi://project/${PROJECT_ID}/run/${OP_ID}` }),
        },
        generationPlanning: issueGenerationPlanningForTest(async () => ({
          operationId: OP_ID,
          executionState: "succeeded",
          nextAction: "place_on_timeline",
        })),
      } as never,
    ) as Record<string, unknown>;
    expect(merged).toMatchObject({
      executionState: "succeeded",
      nextAction: "place_on_timeline",
      readyNodeIds: nodeIds,
    });
  });

  it("6/6 completed shots with realistic reserved-only ledger reports approved cap 12 credits, all 6 nodeIds, and place_on_timeline", () => {
    const childIds = Array.from({ length: 6 }, (_, i) => `canvas-${i + 1}`);
    const nodeIds = Array.from({ length: 6 }, (_, i) => `node-${i + 1}`);
    const childRuns = new Map(
      childIds.map((id, i) => [id, makeChildCanvasRun(id, nodeIds[i]!, "completed", { authorized: 2, reserved: 2, actual: 0 })]),
    );
    const parentRun = makeSixShotParentRun({
      presentations: [
        {
          shotIds: Array.from({ length: 6 }, (_, i) => `shot-${i + 1}`),
          openedAt: NOW,
          fromGate: 0,
          closed: { at: NOW, by: "handed_to_canvas" },
          handOvers: childIds.map((canvasRunId, i) => ({
            shotId: `shot-${i + 1}`,
            by: "gesture" as const,
            at: NOW,
            canvasRunId,
            settled: { at: NOW, outcome: "accepted" as const },
          })),
        },
      ],
    });
    const runProj = safeRunProjection(parentRun, (id) => childRuns.get(id));
    expect(runProj.status).toBe("completed");
    expect(runProj.budget).toEqual({ currency: "CNY", authorized: 12, actual: null });
    const runOut = buildToolOutcome("nomi_read", { target: "run", projectId: PROJECT_ID, runId: OP_ID }, runProj, "zh-CN");
    expect(runOut.text).toContain("已完成 6/6 镜");
    expect(runOut.text).toContain("已批准上限 12 积分");
    expect(runOut.text).toContain("nomi_timeline_edit");
    expect(runOut.text).not.toContain("尚未花费");
    expect(runOut.text).not.toContain("定创意方向");
    for (const nodeId of nodeIds) expect(runOut.text).toContain(nodeId);

    const opDeps = {
      readCanvasRun: (_op: GenerationOperation, _lease: ProjectLeaseV2, id: string) => childRuns.get(id),
    } as GenerationPlanningCallDependencies;
    const opRead = handleReadOperation(opDeps, makeSixShotOperation(parentRun), lease, OP_ID) as Record<string, unknown>;
    const opOut = operationOutcome("nomi_read", { target: "operation", projectId: PROJECT_ID, operationId: OP_ID }, opRead, "zh-CN");
    expect(opOut.text).toContain("已完成 6/6 镜");
    expect(opOut.text).toContain("已批准上限 12 积分");
    expect(opOut.text).toContain("nomi_timeline_edit");
    expect(opOut.text).not.toContain("尚未花费");
    expect(opOut.text).not.toContain("定创意方向");
    for (const nodeId of nodeIds) expect(opOut.text).toContain(nodeId);
  });

  it("open presentation (awaiting_user) keeps run and operation aligned without saying 定创意方向", () => {
    const parentRun = makeSixShotParentRun({
      presentations: [{ shotIds: ["shot-1", "shot-2"], openedAt: NOW, fromGate: 0 }],
    });
    const runProj = safeRunProjection(parentRun);
    expect(runProj.batchProgress?.state).toBe("awaiting_user");
    const runOut = buildToolOutcome("nomi_read", { target: "run", projectId: PROJECT_ID, runId: OP_ID }, runProj, "zh-CN");
    expect(runOut.text).toContain(desktopT("batch.awaitingUser", {}, "zh-CN"));
    expect(runOut.text).not.toContain("定创意方向");
    expect(runOut.outcome).toMatchObject({ status: "awaiting_user", nextActions: ["await_user"] });
  });

  it("counterexample: 5 completed + 1 failed shot never claims 6/6 or completed in either run or operation", () => {
    const childIds = Array.from({ length: 6 }, (_, i) => `canvas-${i + 1}`);
    const nodeIds = Array.from({ length: 6 }, (_, i) => `node-${i + 1}`);
    const childRuns = new Map(
      childIds.map((id, i) => [
        id,
        makeChildCanvasRun(id, nodeIds[i]!, i === 5 ? "needs_attention" : "completed", { authorized: 2, reserved: i === 5 ? 2 : 0, actual: i === 5 ? 0 : 2 }),
      ]),
    );
    const parentRun = makeSixShotParentRun({
      presentations: [
        {
          shotIds: Array.from({ length: 6 }, (_, i) => `shot-${i + 1}`),
          openedAt: NOW,
          fromGate: 0,
          closed: { at: NOW, by: "handed_to_canvas" },
          handOvers: childIds.map((canvasRunId, i) => ({
            shotId: `shot-${i + 1}`,
            by: "gesture" as const,
            at: NOW,
            canvasRunId,
            settled: { at: NOW, outcome: "accepted" as const },
          })),
        },
      ],
    });
    const runProj = safeRunProjection(parentRun, (id) => childRuns.get(id));
    expect(runProj.batchProgress?.state).toBe("needs_attention");
    expect(runProj.batchProgress?.completedShots).toHaveLength(5);
    expect(runProj.batchProgress?.attentionShots).toHaveLength(1);
    const runOut = buildToolOutcome("nomi_read", { target: "run", projectId: PROJECT_ID, runId: OP_ID }, runProj, "zh-CN");
    expect(runOut.text).not.toContain("已完成 6/6 镜");
    expect(runOut.text).not.toContain("nomi_timeline_edit");
    expect(runOut.outcome).toMatchObject({ status: "needs_attention" });

    const opDeps = {
      readCanvasRun: (_op: GenerationOperation, _lease: ProjectLeaseV2, id: string) => childRuns.get(id),
    } as GenerationPlanningCallDependencies;
    const opRead = handleReadOperation(opDeps, makeSixShotOperation(parentRun), lease, OP_ID) as Record<string, unknown>;
    const opOut = operationOutcome("nomi_read", { target: "operation", projectId: PROJECT_ID, operationId: OP_ID }, opRead, "zh-CN");
    expect(opOut.text).not.toContain("已完成 6/6 镜");
    expect(opOut.text).not.toContain("nomi_timeline_edit");
    expect(opOut.outcome).toMatchObject({ status: "needs_attention" });
  });

  it("truly unstarted draft (no presentations) still reports draft / 定创意方向（尚未花费）", () => {
    const draftRun = makeSixShotParentRun();
    const runProj = safeRunProjection(draftRun);
    expect(runProj.batchProgress).toBeUndefined();
    expect(runProj.status).toBe("draft");
    const zh = buildToolOutcome("nomi_read", { target: "run", projectId: PROJECT_ID, runId: OP_ID }, runProj, "zh-CN");
    expect(zh.text).toContain("草稿");
    expect(zh.text).toContain("定创意方向（尚未花费）");
  });
});
