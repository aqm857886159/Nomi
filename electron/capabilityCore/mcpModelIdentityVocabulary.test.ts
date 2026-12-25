import { describe, expect, it } from "vitest";
import { projectCanvasRead } from "../shared/agentCapabilities/canvasRead";
import { plannedNodeIdentity } from "../shared/agentCapabilities/canvasWrite";
import { buildToolErrorOutcome } from "./mcpToolErrorResults";
import { modelSpecRow } from "../shared/agentCapabilities/modelSpecProjection";
import { MCP_TOOL_RESOLVER } from "./mcpToolCatalog";
import { validateToolArguments } from "./mcpInputValidationDetails";

const plan = MCP_TOOL_RESOLVER.resolve("nomi_operation_plan")!;
const leaseHandle = "lease";
const entry = { modelId: "org/image", vendor: "studio", kind: "image", label: "Image", modes: [], modelAlias: null, defaultModeId: "" } as const;

describe("MCP model and effect vocabulary", () => {
  it("reuses the listed model for detail, drafting, per-shot edits and canvas nodes", () => {
    expect(plan.annotations).toMatchObject({ destructiveHint: false });
    const { model } = modelSpecRow({ ...entry, modes: [] });
    expect(model).toBe("org/image@studio");
    const read = MCP_TOOL_RESOLVER.resolve("nomi_read")!;
    const canvas = MCP_TOOL_RESOLVER.resolve("nomi_canvas_edit")!;
    const node = { clientId: "n", title: "Image", prompt: "sun", kind: "image", model };
    const rows = [entry, { ...entry, vendor: "other" }];
    const meta = plannedNodeIdentity(rows, model);
    expect(meta).toEqual({ modelKey: entry.modelId, vendor: entry.vendor });
    expect(() => plannedNodeIdentity(rows, entry.modelId)).toThrow();
    expect(projectCanvasRead({ nodes: [{ ...node, id: "n", meta }] }).nodes[0]?.model).toBe(model);
    expect(read.build({ target: "model", model })).toEqual({ modelId: model });
    for (const [tool, args] of [
      [read, { target: "model", model }],
      [canvas, { leaseHandle, operation: "create_canvas_nodes", summary: "sun", nodes: [node] }],
      [plan, { leaseHandle, prompt: "sun", model }],
      [plan, { leaseHandle, shots: [{ prompt: "sun", model }] }],
      [plan, { leaseHandle, operationId: "o", patch: { model } }],
    ] as const) {
      for (const schema of [tool.inputSchema, tool.runtimeInputSchema])
        expect(validateToolArguments(tool.name, schema, args)).toBeNull();
    }
    expect(plan.build({ leaseHandle, prompt: "sun", model })).toMatchObject({ modelId: model });
    expect(plan.build({ leaseHandle, shots: [{ model }] })).toMatchObject({ shots: [{ modelId: model }] });
    expect(plan.build({ leaseHandle, operationId: "o", shotId: "close", patch: { model } })).toMatchObject({
      operationId: "o", shotId: "close", patch: { modelId: model },
    });
  });

  it("rejects obsolete fields before execution and points to the replacement", () => {
    for (const old of ["vendor", "modelKey"]) {
      expect(plan.inputSchema.properties).not.toHaveProperty(old);
      const error = validateToolArguments(plan.name, plan.runtimeInputSchema, { leaseHandle, prompt: "sun", [old]: "x" });
      expect(error).toMatchObject({ nextAction: expect.stringContaining("model") });
      expect(buildToolErrorOutcome(plan.name, error, "en").text).toContain('did you mean "model"');
    }
  });

  it.each([
    ["nomi_timeline_edit", "undo"],
    ["nomi_canvas_maintenance", "undo_canvas_delete"],
  ])("only accepts changeId for %s undo", (name, operation) => {
    const tool = MCP_TOOL_RESOLVER.resolve(name)!;
    const address = { leaseHandle, operation, ...(operation === "undo" && { expectedRevision: "rev" }) };
    for (const schema of [tool.inputSchema, tool.runtimeInputSchema]) {
      expect(schema.properties).not.toHaveProperty("undoToken");
      expect(validateToolArguments(name, schema, { ...address, changeId: "receipt" })).toBeNull();
      const invalid = validateToolArguments(name, schema, { ...address, undoToken: "receipt" });
      expect(invalid).toMatchObject({ nextAction: expect.stringContaining("changeId") });
      expect(buildToolErrorOutcome(name, invalid, "en").text).toContain('did you mean "changeId"');
    }
    expect(tool.build({ ...address, changeId: "receipt" })).toMatchObject({ changeId: "receipt" });
  });

  it("tells an edit that wrote operations beside plan to put them inside plan", () => {
    const tool = MCP_TOOL_RESOLVER.resolve("nomi_timeline_edit")!;
    const operations = [{ kind: "place", items: [{ sourceId: "node-1" }] }];
    const plan = { planId: "p", baseRevision: "r", summary: "s" };
    const edit = { leaseHandle, operation: "apply" };
    for (const schema of [tool.inputSchema, tool.runtimeInputSchema]) {
      for (const args of [{ ...edit, operations }, { ...edit, plan, operations }]) {
        const outside = validateToolArguments(tool.name, schema, args);
        expect(outside).toMatchObject({ nextAction: expect.stringContaining("plan.operations") });
        expect(buildToolErrorOutcome(tool.name, outside, "en").text).toContain('did you mean "plan.operations"');
      }
      // Already inside plan: nothing to move, and a different mistake keeps its own words.
      expect(validateToolArguments(tool.name, schema, { ...edit, plan: { ...plan, operations } })).toBeNull();
      const inside = validateToolArguments(tool.name, schema, { ...edit, plan: { ...plan, operations }, extra: 1 });
      expect((inside as unknown as { nextAction: string }).nextAction).not.toContain("plan.operations");
    }
    // The same word on another tool has no plan to go into.
    const read = MCP_TOOL_RESOLVER.resolve("nomi_read")!;
    const elsewhere = validateToolArguments(read.name, read.runtimeInputSchema, { target: "projects", operations });
    expect((elsewhere as unknown as { nextAction: string }).nextAction).not.toContain("plan.operations");
  });

  it.each(["run", "operation"])("only the destructive %s tool can cancel", (kind) => {
    const control = MCP_TOOL_RESOLVER.resolve(`nomi_${kind}_control`)!;
    const cancel = MCP_TOOL_RESOLVER.resolve(`nomi_${kind}_cancel`)!;
    const ids = { leaseHandle, projectId: "p", [kind + "Id"]: "id" };
    expect(control.annotations).toMatchObject({ destructiveHint: false });
    expect(cancel.annotations).toMatchObject({ destructiveHint: true });
    const safe = kind === "run" ? { action: "pause" } : { action: "reconcile", outcome: "found" };
    for (const schema of [control.inputSchema, control.runtimeInputSchema]) {
      expect(validateToolArguments(control.name, schema, { ...ids, ...safe })).toBeNull();
      expect(validateToolArguments(control.name, schema, { ...ids, ...safe, action: "cancel" })).not.toBeNull();
      expect(validateToolArguments(control.name, schema, ids)).not.toBeNull();
    }
    expect(validateToolArguments(cancel.name, cancel.runtimeInputSchema, ids)).toBeNull();
    expect(validateToolArguments(cancel.name, cancel.runtimeInputSchema, { ...ids, action: "pause" })).not.toBeNull();
    expect(cancel.method).toBe(kind === "run" ? "production.control" : "nomi_cancel_generation");
    expect(cancel.build(ids)).toEqual(kind === "run" ? { ...ids, action: "cancel" } : ids);
  });
});
